# Local AI Time Log analysis

## Setup

Open Data Base → AI agent setup. Enter your approved OpenAI-compatible base URL (including /v1/), API key (EMPTY for no real authentication), model, temperature and max tokens. Default model is nvidia/nemotron-3.5-super-vl-120b-a12b, temperature 0.7, max tokens 10000. Existing saved settings are retained. Use the exact served model ID configured on your internal endpoint (the NVIDIA catalog ID is only a default). The URL intentionally starts blank because the repository is public. Settings persist in %LOCALAPPDATA%/WaveLab/ai_agent.json on Windows, or ~/.config/WaveLab/ai_agent.json; WAVELAB_DATA_DIR overrides this location for isolated tests. The API key is stored in plaintext in the user profile, never exported to conversation files or returned to the browser. Blank keeps the saved key; EMPTY replaces it. Save & test vision sends only a synthetic red rectangle and a short question. A returned answer does not by itself prove that the model correctly interpreted the image.

## Analysis

1. Plot the parameters to analyze in Parameters. Define time Time Logs using Set Log. AI analysis uses all populated chart tiles, not just the selected tile; saved per-chart Time Log annotations and existing visibility settings are respected.
2. Click AI 분석. Enter analysis instructions and a prompt. Save/Load instructions supports local TXT/MD files; saving also remembers the instructions in browser local storage.
3. Click 분석 실행 and approve the destination. HTTP additionally requires acknowledgement; HTTP is not encrypted. No automatic outbound requests are made.
4. The program loads Time Logs in ascending start time (clips overlapping Time Logs to dataset boundaries, excludes wholly out-of-range/invalid Time Logs), waits for each chart range to load and captures the plot area with html2canvas. It sends exactly one image per vision request plus analysis instructions, task, chart names, displayed scales, reference line metadata and available displayed statistics. It does not send the complete database or raw arrays. Individual Time Log outputs use min(configured max tokens, 4096).
5. After the Time Logs, the program captures the full dataset range and sends that image with the previous textual findings. Long evidence is compacted through text-only calls, preserving the complete Time Log reports in the displayed history. If there are no Time Logs, only full-range analysis is requested. The final report uses the configured max tokens. Actual context length and vision support depend on the server; no universal tokenizer is assumed. If the server reports an error, the run stops with prior results retained; truncation is explicitly marked.
6. Original chart X/Y ranges are restored at completion or failure (unless dataset was replaced). Stop is cooperative: it waits for the current capture/request, which has a 180-second HTTP timeout, not an immediate server cancellation. Do not edit the database in a separate browser tab during a run. The UI is modal; settings revision checks prevent accidentally switching the confirmed AI destination mid-run.
7. Save JSON / Load JSON stores/restores instructions, prompts, report history and bounded local evidence screenshots (version 2; version 1 is still readable), not credentials. Export HTML saves a self-contained formatted report with actual embedded images and tables; Export MD saves report text and numeric tables without images. Follow-up uses the most recent final report and associated Time Log findings, text only, with explicit authorization. A new analysis does not automatically send previous conversations.

The screenshot is a visual representation and may have limited resolution (maximum roughly 3200x2400, PNG with JPEG fallback, 6 MiB decoded image limit). Visual findings are not precise sample calculations or airworthiness evidence. Confirm findings against raw time series and test-specific requirements. Use only an approved network/server for sensitive data.

## Offline build

The new dependency is OpenAI Python SDK 1.78.0 and its pinned dependency closure. On a connected Windows PC with the same Python 3.11/3.12 architecture, prepare an updated wheelhouse from requirements.txt using the existing offline_build.md procedure. On the build PC install from that wheelhouse; rebuild with build_optimized.py --mode onedir --require-monaco. No cloud OpenAI endpoint is used unless the operator explicitly configures it.

## Tests

Run `node tests/test_ai_analysis.js`, `node tests/test_ai_agent_tools.js` and `python -m unittest discover -s tests -p test_ai_analysis.py`. The JS tests exercise mock chart capture and API orchestration. The Python tests use an injected fake SDK client and temporary settings. Validate real screenshots, Nemotron vision, context capacity, endpoint reachability and Windows EXE packaging in the authorized environment before production use.


## Agent-directed analysis (v2)

The AI 자율 추가 분석 checkbox is enabled by default. For every Time Log and full-range phase the model receives the current screenshot, allowed plotted channels, absolute dataset-relative time interval, remaining budget and earlier evidence summaries. It returns a single JSON decision: zoom, statistics, fft or finish, optionally with observations. WaveLab parses and validates the decision, executes only its read-only allowlisted functions, captures the result, and asks the model to reassess. No arbitrary Python, shell commands, DB mutations or model-directed URL requests are permitted. At most three tool executions per phase and 24 per run; repeated commands within a phase are suppressed. Each request has one image. Planner failure falls back to reporting with available evidence and is recorded in the execution log. This uses a portable JSON decision protocol rather than requiring the serving engine to implement OpenAI native tool_calls. Native tool-call compatibility depends on the server's model parser; the internal server must be tested. The model's reasoning or JSON compliance is not guaranteed.

- Zoom: uses existing strict chart range reload and plot-area capture.
- Statistics: uses existing exact raw-sample statistics endpoint; temporarily enables the relevant chart overlay, captures it, restores the toggle, and records exact min/max, times, mean and sample counts.
- FFT: uses the existing background FFT job, renders a separate spectrum image from its numerical output, and caches the last spectrum so a frequency-only zoom does not recompute FFT. The default plotted band starts at the first positive frequency bin and ends at Nyquist. The model can request another fmin/fmax band; Y limits are recalculated from that band. DC mean and actual 0 Hz magnitude are recorded separately. Nonzero low-frequency components are not automatically deleted. Invalid or sub-two-bin bands are rejected. Existing mean removal, Hann window, 2|FFT|/N magnitude convention and first power-of-two sample selection (max 262144 samples) are unchanged; the actual used time span, sampling frequency and resolution are included. Magnitudes are not coherent-gain-corrected calibrated amplitudes. Irregular sampling is rejected by the existing FFT engine. No raw sample arrays or entire FFT arrays are sent to the AI; selected statistics, peak summaries, metadata and images are sent to the approved endpoint.

## Report format

The backend adds a Korean technical-report format directive independently of the saved instructions. It requests plain numeric text and units, short headings, Markdown pipe tables, observations vs inference, evidence IDs and uncertainty. The front end renders headings, bullets, tables and common legacy TeX formatting using text-only DOM operations. It does not execute model HTML/JS or retrieve remote image URLs. Actual screenshot and spectrum evidence is appended with IDs and deterministic numeric tables. Local image retention is capped at 16 MiB encoded data per run; omitted images are explicitly marked. JSON load/save is limited to 64 MiB. HTML export is self-contained and contains actual sensitive screenshots; handle according to your data policy. Markdown export does not include image bytes. Existing saved instruction text is not automatically overwritten. AI reports require engineering verification.

No new runtime dependencies; rebuild the onedir executable for frozen deployment. NVIDIA reference: https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b/modelcard

AI request headers and bodies are excluded from the application request log in this release. Earlier versions may already have written API keys and images to wavelab.log; review and handle previous logs according to your organization’s security policy, and rotate exposed credentials. This change does not erase existing logs or control AI server-side logging.

FFT regression: `python -m unittest discover -s tests -p test_ai_fft_metadata.py`.

The Hide all logs switch affects chart annotation visibility only. Saved Time Log intervals are still used as analysis ranges; screenshots respect the current switch. The internal `segment` stage and saved JSON `segments` field remain unchanged for compatibility.
