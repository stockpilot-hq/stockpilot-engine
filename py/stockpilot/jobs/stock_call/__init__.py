"""stock_call: the `call` section of every stock's payload (ADR 0019), a Part each: the mechanical forecast (`stockpilot.analysis.stock_calls`)
built from the model tables `prices_raw` and `index_levels`. A derived view (no source, no table of its own; ADR 0018)."""
from stockpilot.analysis import stock_calls
from stockpilot.platform.job import Section

AFTER = ("prices_nse", "indices")

SECTIONS = (Section("stock", "call", stock_calls.bodies_of, stock=True, record=stock_calls.forecast_rows),)
