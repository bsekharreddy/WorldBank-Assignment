"""Record the running, configured app. No fixture responses; failures abort the recording."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'demo-recordings'
OUT.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch()
    context = browser.new_context(viewport={'width': 1280, 'height': 850}, record_video_dir=str(OUT), record_video_size={'width': 1280, 'height': 850}, permissions=['clipboard-read', 'clipboard-write'])
    page = context.new_page()
    video = page.video
    completed = False
    try:
        page.goto('http://localhost:3000')
        page.get_by_role('button', name='Load example').click()
        page.get_by_role('button', name='Analyze briefing').click()
        expect(page.get_by_role('heading', name='Confirm priorities')).to_be_visible(timeout=15000)
        page.wait_for_timeout(800)
        page.get_by_label('Priority 1', exact=True).fill('Expand affordable youth apprenticeships in inland towns.')
        page.get_by_role('button', name='Generate recommendations').click()
        expect(page.get_by_role('button', name='Copy answer')).to_have_count(1, timeout=150000)
        answer = page.locator('.answer').first
        answer.scroll_into_view_if_needed()
        answer.locator('.answer-sources > summary').click()
        page.wait_for_timeout(1200)
        page.get_by_role('button', name='Copy answer').click()
        page.get_by_label('Ask a follow-up').fill('Where could monthly apprenticeship sign-up sessions be held?')
        page.get_by_role('button', name='Send follow-up').click()
        expect(page.locator('.answer:not(.draft)')).to_have_count(2, timeout=150000)
        page.locator('.answer').last.scroll_into_view_if_needed()
        page.locator('.answer').last.locator('.answer-sources > summary').click()
        page.wait_for_timeout(2000)
        completed = True
    finally:
        context.close()
        browser.close()
        if video:
            path = Path(video.path())
            target = OUT / ('fieldnote-demo.webm' if completed else 'incomplete-demo.webm')
            path.replace(target)
            print(f'Recording: {target} (completed={completed})')
