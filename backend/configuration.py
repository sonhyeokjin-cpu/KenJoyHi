"""Configuration apply uses the same derived engine as New Derived."""
import ast
import math


def prepare_recipe(row, known):
    formula = str(row.get('formula') or '').strip()
    custom = str(row.get('custom_py_content') or '').strip()
    if formula and custom:
        raise ValueError('Choose either Formula or Custom Python, not both.')
    if row.get('custom_py') and not custom:
        raise ValueError('Custom Python file content is missing. Attach the .py file again.')
    if not formula and not custom:
        return None, []
    code = custom or formula
    if not custom:
        try:
            ast.parse(formula, mode='eval')
        except SyntaxError:
            pass
        else:
            code = 'result = (' + formula + ')'
    tree = ast.parse(code, mode='exec')
    # Visit name occurrences in source order, not set/hash order. Attribute
    # names (e.g. np.sqrt) are not channel references. The first actual
    # input is the reference time axis, as in New Derived.
    nodes = sorted((n for n in ast.walk(tree) if isinstance(n, ast.Name)),
                   key=lambda n: (n.lineno, n.col_offset))
    inputs = []
    assigned = {'result'}
    for node in nodes:
        if isinstance(node.ctx, ast.Load) and node.id in known and node.id not in assigned and node.id not in inputs:
            inputs.append(node.id)
        # An assignment target is syntactically before the RHS; defer its
        # binding to the next statement below via explicit input detection.
    # Locals that are assigned before any read are not channel inputs unless
    # read on their assignment line (e.g. A = A * 2).
    first_store = {}
    first_load = {}
    for node in nodes:
        if isinstance(node.ctx, ast.Store):
            first_store.setdefault(node.id, node.lineno)
        elif isinstance(node.ctx, ast.Load):
            first_load.setdefault(node.id, node.lineno)
    inputs = [name for name in inputs if first_store.get(name, float('inf')) >= first_load[name]]
    if not inputs:
        raise ValueError('No database input parameter found in the formula or script.')
    if row['parameter_name'] in inputs:
        raise ValueError('A derived parameter cannot reference itself.')
    return code, inputs


def apply_configuration(rows, alignment, get_parameters, load_config, save_config, derive):
    if alignment not in ('linear', 'nearest', 'hold-last'):
        raise ValueError('Invalid alignment policy.')
    if not isinstance(rows, list) or not rows:
        raise ValueError('No configuration rows provided.')
    normalized = []
    seen = set()
    for raw in rows:
        if not isinstance(raw, dict):
            raise ValueError('Invalid configuration row.')
        row = dict(raw)
        name = str(row.get('parameter_name') or '').strip()
        if not name or name in seen:
            raise ValueError('Parameter names must be non-empty and unique: ' + name)
        if row.get('type', 'Raw') not in ('Raw', 'Derived'):
            raise ValueError('Invalid parameter type: ' + name)
        row['parameter_name'] = name
        for field in ('lo', 'hi', 'line1', 'line2', 'line3', 'line4', 'line5', 'line6'):
            value = row.get(field)
            if value is not None and str(value).strip():
                try:
                    numeric = float(value)
                except (ValueError, TypeError) as exc:
                    raise ValueError(f'{name}: {field} must be numeric or blank.') from exc
                if not math.isfinite(numeric):
                    raise ValueError(f'{name}: {field} must be finite.')
        seen.add(name)
        normalized.append(row)

    available = set(get_parameters())
    previous = {row['parameter_name']: row for row in load_config()}
    targets = {row['parameter_name'] for row in normalized if row.get('type') == 'Derived'}
    known = available | targets
    pending = {}
    failures = {}
    created = []
    for row in normalized:
        name = row['parameter_name']
        if row.get('type') != 'Derived':
            continue
        try:
            code, inputs = prepare_recipe(row, known)
            if code is None:
                if name not in available:
                    raise ValueError('Enter a Formula or attach Custom Python.')
                # Existing channel without a recipe: metadata-only configuration.
                continue
            if name in available and previous.get(name, {}).get('type') != 'Derived':
                raise ValueError('Name belongs to an existing channel. Use a new name or first identify the existing channel as Derived without a recipe.')
            pending[name] = (code, inputs)
        except Exception as exc:
            failures[name] = str(exc)

    while pending:
        progress = False
        for name, (code, inputs) in list(pending.items()):
            failed_inputs = [p for p in inputs if p in failures]
            if failed_inputs:
                failures[name] = 'Dependency failed: ' + ', '.join(failed_inputs)
            elif any(p in pending for p in inputs):
                continue
            elif not all(p in available for p in inputs):
                failures[name] = 'Input channel unavailable: ' + ', '.join(p for p in inputs if p not in available)
            else:
                try:
                    derive({'name': name, 'code': code, 'parameters': inputs, 'alignment': alignment})
                    if name not in set(get_parameters()):
                        raise RuntimeError('Derived engine returned without saving the channel.')
                    available.add(name)
                    created.append(name)
                except Exception as exc:
                    failures[name] = str(exc)
            del pending[name]
            progress = True
        if not progress:
            for name in pending:
                failures[name] = 'Circular dependency between derived parameters.'
            break

    # Preserve previous applied metadata on partial failure, except for channels
    # actually created in this request, so retry can recalculate those channels.
    try:
        if failures:
            if created:
                by_name = {row['parameter_name']: row for row in normalized}
                for name in created:
                    previous[name] = by_name[name]
                save_config(list(previous.values()))
        else:
            save_config(normalized)
    except Exception as exc:
        failures['Configuration metadata'] = str(exc)
    return {
        'success': not failures,
        'created': created,
        'failures': [{'parameter': name, 'error': error} for name, error in failures.items()],
        'refresh_parameters': bool(created) or not failures,
        'error': 'Some derived parameters could not be created. Successful channels are retained.' if failures else None,
    }
