# Local AI segment analysis

## Setup

Open Data Base → AI agent setup. Enter your approved OpenAI-compatible base URL (including /v1/), API key (EMPTY for no real authentication), model, temperature and max tokens. Default model is gemma-3-27b-it, temperature 0.7, max tokens 10000. The URL intentionally starts blank because the repository is public. Settings persist in %LOCALAPPDATA%/WaveLab/ai_agent.json on Windows, or ~/.config/WaveLab/ai_agent.json; WAVELAB_DATA_DIR overrides this location for isolated tests. The API key is stored in plaintext in the user profile, never exported to conversation files or returned to the browser. Blank keeps the saved key; EMPTY replaces it. Save & test vision sends only a synthetic red rectangle and a short question. A returned answer does not by itself prove that the model correctly interpreted the image.

## Analysis

1. Plot the parameters to analyze in Parameters. Define time segments using Set Segment. AI analysis uses all populated chart tiles, not just the selected tile; saved per-chart segment annotations and existing visibility settings are respected.
2. Click AI 분석. Enter analysis instructions and a prompt. Save/Load instructions supports local TXT/MD files; saving also remembers the instructions in browser local storage.
3. Click 분석 실행 and approve the destination. HTTP additionally requires acknowledgement; HTTP is not encrypted. No automatic outbound requests are made.
4. The program loads segments in ascending start time (clips overlapping segments to dataset boundaries, excludes wholly out-of-range/invalid segments), waits for each chart range to load and captures the plot area with html2canvas. It sends exactly one image per vision request plus analysis instructions, task, chart names, displayed scales, reference line metadata and available displayed statistics. It does not send the complete database or raw arrays. Individual segment outputs use min(configured max tokens, 1500).
5. After the segments, the program captures the full dataset range and sends that image with the previous textual findings. Long evidence is compacted through text-only calls, preserving the complete segment reports in the displayed history. If there are no segments, only full-range analysis is requested. The final report uses the configured max tokens. Actual context length and vision support depend on the server; no universal tokenizer is assumed. If the server reports an error, the run stops with prior results retained; truncation is explicitly marked.
6. Original chart X/Y ranges are restored at completion or failure (unless dataset was replaced). Stop is cooperative: it waits for the current capture/request, which has a 180-second HTTP timeout, not an immediate server cancellation. Do not edit the database in a separate browser tab during a run. The UI is modal; settings revision checks prevent accidentally switching the confirmed AI destination mid-run.
7. Save JSON / Load JSON stores/restores instructions, prompts and report history, not screenshots or credentials. Export MD saves readable report text. Follow-up uses the most recent final report and associated segment findings, text only, with explicit authorization. A new analysis does not automatically send previous conversations.

The screenshot is a visual representation and may have limited resolution (maximum roughly 3200x2400, PNG with JPEG fallback, 6 MiB decoded image limit). Visual findings are not precise sample calculations or airworthiness evidence. Confirm findings against raw time series and test-specific requirements. Use only an approved network/server for sensitive data.

## Offline build

The new dependency is OpenAI Python SDK 1.78.0 and its pinned dependency closure. On a connected Windows PC with the same Python 3.11/3.12 architecture, prepare an updated wheelhouse from requirements.txt using the existing offline_build.md procedure. On the build PC install from that wheelhouse; rebuild with build_optimized.py --mode onedir --require-monaco. No cloud OpenAI endpoint is used unless the operator explicitly configures it.

## Tests

Run `node tests/test_ai_analysis.js` and `python -m unittest discover -s tests -p test_ai_analysis.py`. The JS tests exercise mock chart capture and API orchestration. The Python tests use an injected fake SDK client and temporary settings. Validate real screenshots, Gemma vision, context capacity, endpoint reachability and Windows EXE packaging in the authorized environment before production use.
