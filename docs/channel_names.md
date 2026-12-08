# Exact channel names and derived formulas

New MAT/CSV imports preserve the source channel name, including ASCII hyphen. SQLite names are strings. New Derived inserts ch("name") when a channel is clicked. Configuration Formula and Custom Python use the same AST-based reference discovery. The first actual reference in source order remains the alignment reference. Subtraction A-B is always subtraction, never a channel reference; use ch("A-B") for that channel.

Existing databases are not renamed: a historical underscore cannot be reversed reliably. Reimport from the original CSV/MAT to recover original names. Old formulas using valid Python identifier names still work on old databases. After reimport, a bare identifier matching a possible old dash-to-underscore name is rejected with an explicit migration error (even if an actual underscore channel also exists). Use ch("exact-name") or ch("exact_name") to disambiguate. No automatic guessing or metadata/configuration migration is performed; review old chart layouts, configuration and formulas after reimport. Channel references must be literal strings. Existing numerical processing and alignment rules are unchanged.

Manual checks: CSV/MAT import with both A-B and A_B, chart/filter/FFT/DB save/restore, New Derived using both names, Configuration dependency order, old underscore-only DB, and ambiguous legacy formula error.


## Diagnosing names that still appear normalized

A merge does not update a locally built EXE. Close every running WaveLab process, pull main and rebuild; for onedir deployments copy the entire new folder, not just the EXE. Back up databases outside build/dist before cleaning. Open the original CSV/MAT (not a previously exported DB). Verify the actual source header/key, since upstream export software may have normalized names already. Do not blindly replace underscores in an existing DB.

Run `python -m unittest discover -s tests -p test_channel_names.py` on the source checkout. The tests exercise CSV and MAT loaders with separate ROTOR-RPM and ROTOR_RPM names and verify numeric values in SQLite. The Windows build smoke test also checks both names via the upload, binary chart and Code Plotting APIs; a failed smoke test is not a verified deployment.

Current import paths (CSV, MAT v7 and v7.3) preserve ASCII and Unicode dash characters; no active dash-to-underscore conversion was found. The upload now compares the exact source names returned by the loader with the SQLite parameter names and rejects mismatches, with a count of dash/underscore names in the upload response/log. CSV headers are inspected before pandas can silently suffix duplicate labels. The audit cannot recover names already changed by the upstream exporter or an existing DB. No automatic rename is attempted.


## Explicit original-name recovery on fresh import

If the upstream exporter has already changed channel keys, WaveLab cannot infer the original punctuation. In the Data Source tab, expand Original channel names, select a UTF-8 CSV with exact header source_name,original_name and one explicit pair per row, then open the original CSV/MAT. Example:

    source_name,original_name
    AHRS_ROLL,AHRS-ROLL
    ROTOR_RPM,ROTOR-RPM

Unmapped keys are preserved exactly. Unknown source keys, duplicate map rows, and collisions with mapped or unmapped channels are rejected before writing channels. The resulting SQLite channel names are the explicit original names, and existing exact-name ch("...") syntax works. The source file is not modified. The selected sidecar remains selected until Clear mapping or page reload; saved DB import requires clearing it. Mapping affects fresh imports only, not historical DBs. Upload audit reports the number of restored names, and warns if source names contain underscores but no dashes; this is diagnostic, not proof of upstream normalization.

The sidecar is limited to 256 KiB. Explicit mapping keys and collisions are preflighted against CSV headers or MAT metadata before the current DB reset, so an invalid name map alone does not destroy the active dataset.
