"""Runs models_body.py section by section so one failing section does not hide the rest."""
import os, re, sys, traceback, json
body = open(os.path.join(os.path.dirname(__file__), "models_body.py")).read()
parts = re.split(r"(?m)^(?=# ----------------)", body)
G = {"__name__": "__main__", "__file__": "models_body.py"}
errors = {}
for i, p in enumerate(parts):
    title = p.splitlines()[0][:60] if p.strip() else str(i)
    try:
        exec(compile(p, f"models_body[{i}:{title}]", "exec"), G)
    except Exception:
        errors[title] = traceback.format_exc()[-900:]
        print("SECTION FAILED", title, "\n", errors[title], flush=True)
        if i == 0: raise
S = G["S"]; S["errors"] = errors
out = G["out"]
json.dump(S, open(f"{out}/model-summary.json", "w"), indent=1, default=str)
print(json.dumps(S, indent=1, default=str)[:7000])
