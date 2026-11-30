# Probe adapter: Python 3
# Protocol: one JSON request line in, one JSON response line out.
import sys, os, json, importlib.util

def main():
    try:
        req = json.loads(sys.stdin.readline() or "{}")
        root = os.environ.get("PSIL_PROJECT_ROOT", os.getcwd())
        file = os.path.join(root, req.get("link", {}).get("file", ""))
        if not os.path.exists(file):
            return {"ok": False, "error": "file not found: " + file}
        module_name = "psil_probe_" + str(abs(hash(file)))
        spec = importlib.util.spec_from_file_location(module_name, file)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        target = module
        for part in req.get("link", {}).get("symbol", "").split("."):
            target = getattr(target, part, None)
        if not callable(target):
            return {"ok": False, "error": "function not found: " + req.get("link", {}).get("symbol")}
        output = target(req.get("input"), **(req.get("context") or {}))
        return {"ok": True, "output": output}
    except Exception as e:
        return {"ok": False, "error": str(e)}

sys.stdout.write(json.dumps(main(), ensure_ascii=False) + "\n")
