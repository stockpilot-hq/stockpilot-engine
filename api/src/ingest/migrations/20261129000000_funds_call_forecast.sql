-- R22: the weekly Buy / Watch call, the shaded forecast range and the ISINs on each fund row.
alter table funds add column call text;
alter table funds add column call_chance real;
alter table funds add column call_cases integer;
alter table funds add column call_reasons text;
alter table funds add column fc_low real;
alter table funds add column fc_mid real;
alter table funds add column fc_high real;
alter table funds add column isins_json text;
