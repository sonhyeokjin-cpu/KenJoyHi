"""Configuration apply uses the same derived engine as New Derived."""
import ast
import math


def referenced_channels(code, known):
    """Discover explicit ch('name') and legacy identifier references in source order.

    Never guess whether a minus operator is part of a channel name.
    """
    known = set(known)
    tree = ast.parse(code, mode='exec')
    nodes = sorted((n for n in ast.walk(tree) if isinstance(n, (ast.Name, ast.Call))),
                   key=lambda n: (n.lineno, n.col_offset))
    first_store = {}
    for node in nodes:
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            first_store.setdefault(node.id, node.lineno)
    # Old sanitized identifiers can collide with real underscore channels.
    # Require explicit selection rather than silently using the wrong data.
    dashed_aliases = {}
    for name in known:
        if '-' in name:
            dashed_aliases.setdefault(name.replace('-', '_'), []).append(name)
    inputs = []
    for node in nodes:
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == 'ch':
            if (len(node.args) != 1 or node.keywords or
                    not isinstance(node.args[0], ast.Constant) or not isinstance(node.args[0].value, str)):
                raise ValueError('Use ch("exact channel name") with a literal string.')
            name = node.args[0].value
            if name not in known:
                raise ValueError(f'Unknown channel: {name!r}')
        elif (isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
              and node.id not in ('result', 'ch')
              and first_store.get(node.id, float('inf')) >= node.lineno):
            name = node.id
            if name in dashed_aliases:
                # No automatic aliasing: the old normalization lost identity.
                choices = sorted(set(dashed_aliases[name]) | ({name} if name in known else set()))
                raise ValueError(f'Legacy/ambiguous channel {name!r}; use explicit ch("name"): {", ".join(choices)}')
            if name not in known:
                continue
        else:
            continue
        if name not in inputs:
            inputs.append(name)
    return inputs


def resolve_workspace_inputs(recipes, known, available=()):
    """Recover exact input order for legacy workspace recipes without executing code."""
    if not isinstance(recipes,list) or len(recipes)>50:
        raise ValueError('Invalid workspace recipe list.')
    result=[]
    seen=set()
    available=set(available)
    for row in recipes:
        if not isinstance(row,dict):
            raise ValueError('Invalid workspace recipe.')
        name,code=row.get('output'),row.get('code')
        if not isinstance(name,str) or not name.strip() or len(name)>1024 or name in seen:
            raise ValueError('Invalid or duplicate workspace output name.')
        if not isinstance(code,str) or not code.strip() or len(code)>24000:
            raise ValueError('Invalid workspace formula: '+name)
        seen.add(name)
        # An existing output is reused; its historical source may not exist here.
        if name in available:
            continue
        try:
            inputs=referenced_channels(code,known)
            if not inputs:
                raise ValueError('No database input channel found.')
            if name in inputs:
                raise ValueError('A derived parameter cannot reference itself.')
            result.append(dict(output=name,inputs=inputs))
        except Exception as exc:
            raise ValueError(f'{name}: {exc}') from exc
    return result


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
    inputs = referenced_channels(code, known)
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
