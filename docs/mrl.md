# MRL parameter description catalog

Open **MRL 불러오기** in the left Plot panel. Select XLSX or JSON in the file picker.

- XLSX: for every applicable worksheet, choose its header row (first 20 rows), Param Code column and Description column. Skip irrelevant worksheets. Matching header labels are preselected when available. Convert merges the selected columns into a JSON array and requests a download. Identical code/description pairs are deduplicated; conflicting duplicate codes are retained for correction.
- JSON: load the exported array directly, e.g. [{"Param Code":"SG_01","Description":"Blade strain"}]. Search, edit, add or delete rows in the editor, and save the edited JSON. These actions change the catalog only; no sampled channel is created or deleted.
- Apply: update only Description for matching names in the current dataset's parameter_config table. Existing formulas, limits, lines, samples and unmatched descriptions remain intact. Show Description is enabled and chart titles/parameter list are refreshed.
- Matching is case-insensitive, preserves underscores in codes, and tries exact name first, then registered code with a known compound-unit suffix, then a unique registered code prefix separated by an underscore. For example SG_01_MV_V -> SG_01, TEMP_DEG_C -> TEMP. Unknown unit suffixes work if the code prefix is unique. Ambiguous matches are skipped and reported; conflicting duplicate codes block application until corrected. If a catalog code is deleted, its previously applied DB description is not cleared automatically.
- Input limits: 25 MiB file, 100 worksheets, 256 columns, 100,000 inspected data rows. XLSX uses cached cell values, not macro or formula execution. Text codes preserve leading zeros; numeric Excel cells may have lost them, so use text cells for codes.
- MRL processing is local and not sent to an AI provider. Applying to a new dataset requires opening the catalog and applying again. Save database to retain descriptions.
