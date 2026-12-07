# Code Plotting AI Agent

Run the current trusted script (or let AI Agent refresh its preview). Select a figure, open AI Agent, mark the image using lines, arrows, rectangles, ellipses, freehand or labels, and enter an optional prompt. Undo and Clear marks only change the visual instructions.

Generate code sends the script, annotated PNG and normalized image coordinates to the configured AI endpoint after destination confirmation. The server returns a complete candidate Python script. Review the script and explicitly approve execution to render a separate preview. Apply replaces the editor and figures only after successful execution; Close discards changes. Monaco supports undo of the applied edit.

The existing Python runner is NOT a security sandbox. Never approve untrusted code. Preview execution may have side effects. The prompt asks the model to preserve data, units and computations, but this is not a guarantee. Verify the result and numeric accuracy independently. Image marks are approximate and not exact axis coordinates. Plotly uses an offline PNG snapshot via its sandboxed preview iframe. The configured model must support vision and complete JSON output. No external CDN is added.

Manual acceptance: Matplotlib and Plotly, multiple figures, each drawing tool, text-only prompt, rejected destination, invalid model output, failed/cancelled preview, Close without Apply, successful Apply and Monaco Undo, offline build, DB-backed data. No model-generated code executes automatically.

## Expanded annotation tools
Select / Move drags existing objects including text/legend boxes. Brush uses adjustable width, opacity and style. Eraser removes whole annotation objects only (never modifies the original plot). Horizontal/vertical lines, double arrows, X/Y bands and editable text boxes are supported. Set options before drawing or use Apply style to selection. Undo/Redo restore drawing edits. The top-right X closes the dialog without applying a candidate; it is disabled while an operation is pending. The original image is always redrawn; selection outlines are excluded from the AI image.

## Consecutive edits

Apply promotes the successfully previewed script and figure to the active Code Plotting workspace and refreshes Original / visual instructions in the open Agent. Marks and prompt are cleared for the next edit. Reopening reuses a successful plot if code, style and relevant DB revision match; if the dataset or code changes, review and approve a fresh execution. Plotly iframe capture retries while the new figure loads. Local Python execution still requires approval for a new run or candidate preview.
