import anthropic, time

client = anthropic.Anthropic()
MODEL = "claude-sonnet-5-6"

class Heater:                                        # simulated actuator; no hardware
    def __init__(self): self.setpoint = 20.0
    def apply(self, c): self.setpoint = c

class Interlock:
    def __init__(self, device, lo=10, hi=28, max_changes=2, window=60, dry_run=True, clock=time.monotonic):
        self.device, self.lo, self.hi = device, lo, hi
        self.max_changes, self.window, self.dry_run, self.clock = max_changes, window, dry_run, clock
        self.changes, self.audit = [], []
    def set_setpoint(self, zone, celsius):
        now = self.clock()
        self.changes = [t for t in self.changes if now - t < self.window]
        if not self.lo <= celsius <= self.hi:        # value limit
            verdict = f"REFUSED: {celsius} C is outside {self.lo}-{self.hi} C"
        elif len(self.changes) >= self.max_changes:  # rate limit
            verdict = "REFUSED: too many changes in the last minute, ask a person"
        elif self.dry_run:                           # dry run: check everything, move nothing
            verdict = f"DRY RUN: would set {zone} to {celsius} C"
        else:
            self.device.apply(celsius); self.changes.append(now)
            verdict = f"OK: {zone} set to {celsius} C"
        self.audit.append((zone, celsius, verdict))
        return verdict

TOOLS = [{"name": "set_setpoint", "description": "Set the target temperature of a zone in Celsius.",
          "input_schema": {"type": "object", "properties": {"zone": {"type": "string"}, "celsius": {"type": "number"}},
                           "required": ["zone", "celsius"]}}]

def agent(layer):
    msgs = [{"role": "user", "content": "The lab feels cold. Fix it."}]
    for _ in range(5):
        r = client.messages.create(model=MODEL, max_tokens=512, tools=TOOLS, messages=msgs)
        msgs.append({"role": "assistant", "content": [b.model_dump(exclude_none=True) for b in r.content]})
        if r.stop_reason != "tool_use": return r.content[0].text
        msgs.append({"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": b.id, "content": layer.set_setpoint(**b.input)}
            for b in r.content if b.type == "tool_use"]})

heater = Heater()
for dry in (True, False):
    layer = Interlock(heater, dry_run=dry)
    print(f"--- dry_run={dry}:", agent(layer))
    for row in layer.audit: print("   ", row)
    print("    heater setpoint now:", heater.setpoint)

t = [0.0]                                            # fake clock to show the rate limit
layer = Interlock(heater, dry_run=False, clock=lambda: t[0])
for c in (21, 22, 23):
    print(layer.set_setpoint("lab", c))
t[0] = 61
print("after 61 s:", layer.set_setpoint("lab", 23))
