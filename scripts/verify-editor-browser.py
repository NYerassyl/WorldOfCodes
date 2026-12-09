"""Real-page keyboard acceptance; Arena stays pending GPT3 approval."""
from pathlib import Path
import json
import re
import os
import subprocess
import sys
import time
from urllib.request import urlopen
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
ARTIFACTS=ROOT/'artifacts'
BASE='http://127.0.0.1:4001'


def ready(url,child):
    for _ in range(150):
        if child.poll() is not None:raise RuntimeError('Editor test service exited')
        try:
            with urlopen(url,timeout=1) as response:
                if response.status==200:return
        except OSError:time.sleep(.1)
    raise RuntimeError('Editor test service startup timeout')


def doc_text(editor):
    return editor.evaluate("(el)=>[...el.querySelectorAll('.cm-line')].map(line=>line.textContent).join('\\n')")


def replace_text(editor,value):
    editor.click();editor.press('ControlOrMeta+a');editor.press('Delete')
    if value:editor.press_sequentially(value)


def keyboard_check(editor,language):
    """CodeMirror behavior shared by every code editor on the site."""
    expect(editor).to_be_visible()
    replace_text(editor,'');editor.press('(')
    assert doc_text(editor)=='()',doc_text(editor)
    editor.press('Tab')  # steps over the auto-closed bracket
    editor.press('x');assert doc_text(editor)=='()x',doc_text(editor)
    replace_text(editor,'');editor.press('"')
    assert doc_text(editor)=='""',doc_text(editor)
    editor.press('Tab');editor.press('x');assert doc_text(editor)=='""x',doc_text(editor)
    before='if ready:' if language=='python' else 'SELECT(' if language=='sql' else 'if (ready) {'
    indent='    ' if language in ('python','java','cpp') else '  '
    replace_text(editor,'')
    # Typing the opener auto-closes it, so only the new line's indentation is compared.
    editor.press_sequentially(before);editor.press('Enter')
    lines=doc_text(editor).split('\n')
    assert lines[0]==before and lines[1]==indent,lines
    family=editor.evaluate("(el)=>getComputedStyle(el.closest('.cm-scroller')).fontFamily")
    assert 'geist mono' in family.lower(),family
    replace_text(editor,'')
    editor.press('Escape');editor.press('Tab')  # Escape then Tab leaves the editor
    assert not editor.evaluate('(el)=>el.contains(document.activeElement)')


def verify():
    ARTIFACTS.mkdir(exist_ok=True)
    env={**os.environ,'PORT':'4001','HOST':'127.0.0.1','FASTAPI_INTERNAL_URL':'http://127.0.0.1:8000'}
    with (ARTIFACTS/'editor-fastapi.log').open('w') as pylog,(ARTIFACTS/'editor-express.log').open('w') as jslog:
        python=subprocess.Popen([sys.executable,'-m','uvicorn','main:app','--app-dir','services/fastapi-backend','--host','127.0.0.1','--port','8000'],cwd=ROOT,env=env,stdout=pylog,stderr=pylog)
        node=subprocess.Popen(['node','server/index.js'],cwd=ROOT,env=env,stdout=jslog,stderr=jslog)
        try:
            ready('http://127.0.0.1:8000/api/health',python);ready(BASE+'/api/health',node)
            with sync_playwright() as p:
                browser=p.chromium.launch()
                api=p.request.new_context(base_url=BASE)
                suffix=uuid4().hex.translate(str.maketrans('0123456789','abcdefghij'))[:16]
                response=api.post('/api/auth/register',data={'email':suffix+'@example.com','nickname':'editor'+suffix,'password':'test-password-123'})
                assert response.status==201,response.text()
                account=response.json()
                # The new Python course completes a lesson only after its quiz
                # passes, so unlock the first exercise topic through the API.
                intro=json.loads((ROOT/'services/learning-backend/content/python/00-meet-python.json').read_text())['topics']
                for topic in intro:
                    quiz=api.post('/api/learning/lessons/'+topic['id']+'/quiz',data={'answers':[item['answer'] for item in topic['quiz']]},headers={'Authorization':'Bearer '+account['token']})
                    assert quiz.status==200,quiz.text()
                context=browser.new_context(viewport={'width':1440,'height':1100},storage_state={'cookies':[],'origins':[{'origin':BASE,'localStorage':[{'name':'worldofcodes-session-v1','value':account['token']}]}]})
                page=context.new_page()
                try:
                    page.goto(BASE+'/#algorithms/algo-two-sum')
                    keyboard_check(page.locator('.ide-work .cm-content'),'python')
                    page.screenshot(path=str(ARTIFACTS/'editor-challenges.png'),full_page=True)
                    print('PASS: Challenges pairs, quotes, Python Enter, Tab, focus escape and monospace.',flush=True)
                    page.goto(BASE+'/#learn/python/pcc-ch02-first-program')
                    page.get_by_role('tab',name=re.compile('^Exercises')).click()
                    keyboard_check(page.locator('.python-exercise .cm-content'),'python')
                    print('PASS: server Python lesson practice uses the same keyboard behavior.',flush=True)
                    page.goto(BASE+'/#learn/sql/sql-lab-lesson')
                    keyboard_check(page.locator('.lesson-example .cm-content'),'sql')
                    print('PASS: SQL lesson example uses two-space indentation.',flush=True)
                    page.goto(BASE+'/#learn/javascript/js-basics')
                    page.get_by_role('tab',name='03 Code lab',exact=True).click()
                    keyboard_check(page.locator('.panel .cm-content'),'javascript')
                    page.screenshot(path=str(ARTIFACTS/'editor-local-lesson.png'),full_page=True)
                    print('PASS: local JavaScript Code lab pairs, Enter, Tab, focus escape and monospace.',flush=True)
                    page.goto(BASE+'/#copy')
                    # Three unlocked intro quizzes paid 20 XP and 5 coins each.
                    unlocked=api.get('/api/users/me',headers={'Authorization':'Bearer '+account['token']}).json()
                    assert unlocked['xp']==60 and unlocked['coins']==15,unlocked
                    stage=page.locator('.typing-stage')
                    expect(stage).to_be_visible()
                    stage.click()
                    first=page.locator('.typing-text [data-i="0"]')
                    expect(first).to_be_visible()
                    target=first.inner_text()
                    wrong='~' if target!='~' else '^'
                    page.keyboard.type(wrong)
                    expect(first).to_have_class(re.compile(r'\bbad\b'))
                    page.keyboard.press('Backspace')
                    page.keyboard.type(target)
                    expect(first).to_have_class(re.compile(r'\bok\b'))
                    profile=api.get('/api/users/me',headers={'Authorization':'Bearer '+account['token']}).json()
                    assert profile['xp']==unlocked['xp'] and profile['coins']==unlocked['coins']
                    page.screenshot(path=str(ARTIFACTS/'editor-typing-lab.png'),full_page=True)
                    print('PASS: Typing Lab marks wrong and right keys, Backspace takes a key back and typing earns no unearned reward.',flush=True)
                    (ARTIFACTS/'editor-result.json').write_text(json.dumps({'status':'passed','pages':['Challenges','server Python lesson','SQL example','local JavaScript lab','Typing Lab'],'arena':'unchanged; pending GPT3 approval'},indent=2))
                except BaseException:
                    page.screenshot(path=str(ARTIFACTS/'editor-failure.png'),full_page=True)
                    raise
                finally:browser.close()
        finally:
            for child in (python,node):
                if child.poll() is None:child.terminate();child.wait(timeout=10)


if __name__=='__main__':verify()
