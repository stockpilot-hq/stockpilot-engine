import json
print("," + ",".join(json.load(open("trial/run.json"))["stages"]) + ",")
