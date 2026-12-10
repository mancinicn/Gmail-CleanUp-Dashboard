# Builds the real dashboard + server on a fake mailbox: python3 build_ui.py <output folder>, then open index.html
import sys,os
T=os.path.dirname(os.path.abspath(__file__))+'/'; R=T+'../'
srv=open(R+'Código.js',encoding='utf-8').read(); ui=open(R+'Dashboard.html',encoding='utf-8').read()
names='triage saveTriageRules keepSender organize sortPreview sortSenders setSkipped peek find preview act previewCombo actCombo suggestions hideSuggestion undo getHistory getLabels getStats getProgress syncNow unsubscribe confirmUnsub getPrivateText previewPrivate savePrivate'.split()
# server runs in its own function scope so names don't clash with the dashboard's
js='(function(){'+open(T+'mock.js').read()+srv+open(T+'seed.js').read()+'\nconst SERVER={'+','.join(names)+'};window.T={SHEETS,GM,PROPS,COL,CALLS,SERVER,lock:v=>LOCK_BUSY=v,delay:v=>DELAY=v};})();'
ui=ui.replace('<script src="https://www.gstatic.com/charts/loader.js"></script>','<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><script>'+js.replace('</script','<\\/script')+'</script>')
open(os.path.join(sys.argv[1],'index.html'),'w',encoding='utf-8').write(ui)
