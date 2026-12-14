# Demo and acceptance checklist

Run the setup in the README first. A live model is required to demonstrate real recommendations. This checklist is not a record of completed browser tests.

## A 60–90 second recording

1. Start from the empty workspace at `http://localhost:3000`.
2. Load the example and analyze it. Show both completed progress steps and open a reference passage.
3. Edit one priority, then approve by clicking Generate recommendations. Capture visible streaming, then the completed response.
4. Open the answer's evidence list and compare a citation with its exact passage. Copy the answer.
5. Ask “Where could monthly apprenticeship sign-up sessions be held?” and show the supplemental community delivery evidence.
6. End with the finished answer. Optionally resize to mobile width to demonstrate the responsive layout.

Record the actual app using a screen recorder, or run the optional script below. Don't include API keys or unrelated windows. Submit the resulting recording alongside the repository.

```bash
python -m pip install playwright
python -m playwright install chromium
python docs/record-demo.py
```

## Manual verification before submission

- Desktop at 1280×800 and mobile at 390×844: no horizontal page overflow; text and controls remain legible. Keyboard navigation reaches all controls; labels are announced. Check contrast and focus in the browser.
- Start analysis; stop if possible, then retry. The steps may complete too quickly to stop on a local machine; that is normal. Repeat during generation, which is slower. Confirm partial output remains marked incomplete and retry replaces it with a fresh answer.
- During generation, change the briefing. Confirm the previous output and references are invalidated and no late tokens appear. Re-analyze, edit a priority and regenerate.
- Unset the model key and restart the backend, or use an unavailable model. Confirm the visible error is useful. Restore configuration and retry. Confirm no key appears in browser requests or UI.
- Check the model answer uses 27% rather than 22%, annual flood risk rather than the old three-to-four-year estimate, the existing R7/R12 roads, and real cited passage IDs. It should not recommend the airport, misattribute Veridia or Kestrel projects, or invent a funding commitment. Model output is nondeterministic; review each assertion against the shown evidence.
- Ask a narrow follow-up and check its reference list. Test the bonus question above.
- Verify the production build and run all tests again after any changes. Commit the generated npm lockfile.
