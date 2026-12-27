# docker-energy-app

A small, read-only web app (installable as a PWA) for a home energy system with solar panels, a home
battery, a smart meter and smart plugs. It answers two questions at a glance: *what is the house
doing now* and *how did today go*. The interface is in Dutch.

It is built for daily use on a phone, a tablet and a wall screen. Analysis stays in Grafana; every
card can link to the matching Grafana dashboard.

## What it shows

### Thuis

- **Nu:** a flow picture of who feeds whom: sun on top, grid left, house right, battery at the
  bottom, one line per pair (`app_live.flow_*_w`), coloured by source (yellow = sun, red = grid, purple =
  battery), with idle routes as faint grey dashes. Each circle holds an icon, the live value and,
  where it applies, today's kWh. Gas today sits top left, the outdoor temperature top right (the time of the reading
  is in its detail sheet).
- **Stekkers:** one chip per smart plug with its live power, and their sum.
- **Vandaag:** generated with the share used yourself (not exported: used directly or stored),
  house use, self-sufficiency, imported and exported, 00:00 – now.
- **Geld vandaag:** the energy bill so far, and an estimate of what the battery saved today under the
  2027 rules (no net metering), clearly marked as calculated.
- **Batterij:** (also in the flow picture: charge level, state and the temperature the battery
  reports) charge level with the lower limit, energy available above it, charged and discharged
  today.
- **Today in detail behind a tap:** the sun opens a sheet per solar string (live voltage, current and
  power, today's energy per string against each plane's forecast, minutes at low voltage, a bar per
  hour), and the house, grid, gas (with the outdoor temperature), battery and plug circles open today per hour (against
  yesterday, import and export, gas with the outdoor temperature, the charge curve). Each plug opens
  its own sheet: today per hour against its usual hour (median of 14 days), so far against its usual
  day so far, its share of the house; "Alle stekkers" lists them all. Read only while such a sheet is open.
- A status pill (stale sources, warnings) and a sheet behind every number. There is one sheet per
  subject, wherever it is opened from, and all have the same shape: the value, one line, a chart, a few
  facts, and "Hoe berekend" (method, caveats, source and the link to Grafana), closed until tapped.
- Made for a phone: a sheet closes by pulling it down (or a quick flick) from its top, and a finger on
  a chart shows the value of the bar or hour under it (sliding sideways moves it; on a screen's chart a
  tap still opens its sheet, so there only a slide shows values). A mouse gets the same label by
  hovering, at once and following the cursor, instead of the browser's own tooltip.
  Touch screens show no ✕ on a sheet (still there for screen readers), mouse screens no grab bar.
- A wall view at `/?kiosk`: always dark, large numbers, a clock, a small shift every minute against
  burn-in, dimmed at night, and a screen wake lock. Without fresh data (over 30 s) it dims, the lines
  stop and "verouderd · HH:MM" shows under the clock, so old numbers never read as live.

### Historie

One day, week, month or year at a time (‹ › to page back), against the same period last year: totals
for energy, money and gas with the change, gas per degree day, and bars for generated and used energy
(per hour for a day, per day for a week or month, per month for a year) with last year as a grey line. While a period is still running, last
year is counted up to the same day. Every total opens a sheet with a chart of the selected period:
running totals against last year, the share per day, import and export, the bill stacked by part,
gas against degree days. An **Auto** card (week, month, year) shows charging at home, at work and on
the road against last year, and says up to when home sessions have been imported. Below them the battery's charge level for the same period: the
curve per 5 minutes for a day, and for longer periods a bar from the lowest to the highest level per
day (per month for a year), coloured by level like the Batterij chart.

### Geld

- **Energierekening:** this month and this year, with the parts (electricity, gas, fixed costs).
- **Energierekening per maand:** this year per month, last year as a grey line (negative months
  below zero).
- **Bespaard door de batterij** (calculated): today, this month and since installation, under the
  rules that apply from 2027; with `BATTERY_PRICE_EUR` set, a payback bar against that price.
- **Klaar voor 2027** (calculated): this year's measured energy billed at the 2027 rules and prices,
  next to the real bill, per part.

### Contracten

`#contracten` (from Geld and Meer): every energy contract with its prices, status (lopend, komend,
afgelopen) and what each term cost: kWh and m³, each cost part, the total and the average per day,
plus solar and self-sufficiency over the term. Tap a contract for the details. Read-only; entering a
new contract still happens in the source (see the deployment notes).

### Batterij

- **Nu:** charge level with the lower limit, the power of the cells (laadt / ontlaadt / rust),
  energy available above the lower limit, temperature. Live, from the same stream as Thuis.
- **Geladen en ontladen:** today, since new (the battery's lifetime counters), and the efficiency at
  the cells over the last 30 days.
- **Gezondheid:** the battery's own state-of-health figure, its rated capacity, full cycles since new
  (charged ÷ capacity) and today's temperature range.
- **Laadniveau vandaag:** the charge level from midnight to now with the two limits as dashed steps.
- **Rendement per vermogen:** per power band over the last 30 days, which share comes out on the other
  side for each path (sun → battery + house, battery → house, socket → battery, sun → house).

### Meer

- **Basislast:** the house's mean power between 01:00 and 05:00, last night and as the median of the
  last 30 nights (and the same 30 nights a year earlier), with a bar per night for the last 60.
  Nights with the car charging at home are greyed and left out: the charger counts as house use.
- **Stekkers:** per plug, kWh today and its mean power last night, plus what was left for the rest of
  the house that night.
- **Status:** every source with when it last reported: the live ones from Thuis plus the
  background ones (PVOutput and Mindergas uploads and charge-card sessions as recorded by the
  service that sends them, the contract-price sync and the weekly summary as recorded by the job
  that runs them (`upload_status` rows `prices` and `telegram`), daily weather means, the database's
  scheduled jobs, the latest odometer reading), and the warnings; a failed upload or job shows its
  error text.
- **Uitleg:** a glossary of the terms the app uses, and links (contracts, wall view, Grafana).

The screens switch by the address's `#hash` (`#batterij`, `#meer`); each screen's data is fetched only
while that screen is open.

## How it works

- **Read-only by construction.** The app connects to PostgreSQL/TimescaleDB with a role that may only
  `SELECT` a few views and run a few read-only functions. It never talks to a device and never writes.
- **All rules live in SQL.** The views decide what each number means, so the app shows the same
  figures as anything else reading that database. The app formats and draws.
- **One reader for every screen.** While at least one screen is connected, a background task reads
  the live view every `LIVE_INTERVAL` seconds and the day views every `TODAY_INTERVAL` seconds, and
  pushes the result to all screens over Server-Sent Events. With no screen open it reads nothing.
- **No build step.** Python (Starlette, uvicorn, psycopg 3) on the server; plain HTML, CSS and
  JavaScript modules in the browser. The flow picture is SVG. `static/app.js` is the module the page
  loads (screen switch, tabs, the data stream, wall view, start); it imports `util.js` (helpers,
  state), `home.js` (Thuis), `sheets.js` (the pop-ups), `history.js`, `screens.js` (Geld,
  Contracten, Meer, Batterij), `detail.js` (day charts) and `touch.js` (chart values, swipe).
- **Nothing runs for a page nobody sees.** After a minute hidden (another tab, a locked phone) the
  page closes its event stream and stops its timers, so the server stops reading (it reads only while
  a screen is connected); back in view it reconnects at once. The wall view stays live.
- **Follows a deploy by itself.** `/api/config` carries a build id (a hash of the server's own files).
  The page checks it on every reconnect and when it comes back into view: the wall view reloads at
  once, a phone or browser when it is hidden or the moment it is opened again, never mid-use.
- **Compressed:** pages, scripts and JSON answers are gzipped (the event stream is not, so updates
  aren't held back).
- **Offline:** a service worker keeps the app shell; the page keeps the last values and marks them
  "verouderd" (stale).

### The views it expects

| View | Rows | Used for |
|---|---|---|
| `app_live` | one | newest power values, charge level, limits, source timestamps, plugs (JSON array), outdoor temperature and its time, and who feeds whom for the flow picture: `flow_sun_bat_w`, `flow_sun_house_w`, `flow_sun_grid_w`, `flow_bat_house_w`, `flow_bat_grid_w`, `flow_grid_house_w`, `flow_grid_bat_w` (all ≥ 0; null hides the line) |
| `app_today` | zero or one | today's totals and money |
| `app_battery_savings_today` | zero or one | the calculated battery savings and their inputs |
| `app_battery_soc_today` | 0 – 288 | Batterij screen: `time` (5-minute buckets from local midnight), `soc`, `charge_limit_soc`, `discharge_limit_soc` |
| `app_battery_summary` | one (all null without data) | lifetime counters, `rated_kwh`, `full_cycles`, `soh`, temperature now and today's range, today's lowest/highest charge level, `cell_efficiency_30d` and its inputs, `first_reading` |
| `app_battery_efficiency` | nine | per power band (`band`, `label`): out ÷ in for `solar`, `battery`, `socket`, `direct`; null when there are too few readings. The app does not show `direct`: in standby the battery reports its AC output as its PV power, so that ratio is ~1 by construction |
| `app_history(unit, date)` | function → JSON | Historie: the day, week, month or year containing `date`: `start`, `end`, `buckets` and `ly_buckets` (per hour for a day, per day, or per month for a year), `totals` and `ly_totals` (energy, money, gas, degree days and the ratios), `running`, `first_day` ; buckets also carry the bill split, own use and gas on degree-day days, and for a day import, export and gas per hour from the meter counters (`app_history_meter_hours`), for the chart in each Historie sheet |
| `app_history_soc(unit, date)` | function → JSON | Historie's charge-level chart for the same period: `unit`, `start`, `end`, `points[]` for a day (`time`, `soc`, `charge_limit_soc`, `discharge_limit_soc` per 5 minutes), `ranges[]` otherwise (`t`, `min`, `max` per day, per month for a year), `first` (first battery reading). `/api/history` returns it as `soc` |
| `app_money()` | function → JSON | Geld: `savings` (`today_eur`, `month_eur`, `total_eur`, `days`, `since`, `filled_at`), `bill_month` and `bill_year` (net and parts), `bill_2027` (this year at the 2027 rules: parts, `net_eur`, `real_eur`, prices) |
| `app_meer()` | function → JSON | Meer: `usage` (`nights[]` with `night`, `w`, `car`; `last`; `median_30`, `n_30`, `ly_median_30`; `median_365`, `n_365`, `prev_median_365`; `months[]` with `month`, `w`, `n` (36 months); `plugs[]` with `name`, `today_kwh`, `night_w`), `car` (`year_start`, `places[]` with `kind` home/work/public, `sessions`, `kwh`, `solar_kwh`, `reimbursed_eur`, `real_cost_eur`, `billed_eur`; `net_eur`, `last_session`, `reading_day`), `status` (`monta_fetched`, `knmi_fetched`, `knmi_day`, `reading_day`, `jobs_total`, `jobs_failed[]`, `jobs_last_ok`, `uploads` = per service `last_attempt`, `last_ok`, `last_error`, `detail`) |
| `app_contracts()` | function → JSON | Contracten: `contracts[]` with `id`, `name`, `start`, `end`, `kind`, `status`, prices (`p_normal`, `p_low`, `f_normal`, `f_low`, `p_gas`, `p_fixed`), `feedin_bands`, `feedin_cost_per_kwh`, `salderen`, and the term's `days`, kWh, m³, cost parts, `net_eur`, `generated_kwh`, `consumption_kwh`, `self_sufficiency` |
| `app_solar_live` | zero or one | per solar string: newest `east_v`/`east_a`/`east_w`, `west_v`/`west_a`/`west_w`, `strings_time`, and `east_stuck`/`west_stuck` (a string held at low voltage now). Optional, read with `app_live` in its own try |
| `app_solar()` | function → JSON | the Zon sheet: today per hour and in total per string (`east_wh`, `west_wh`, forecasts `*_fc_wh`, minutes at low voltage `*_low_min`), the forecast up to now (`*_fc_sofar_kwh`), first and last low-voltage reading |
| `app_today_detail()` | function → JSON | the other Thuis sheets: `hours[]` (`house_kwh`, `y_house_kwh` yesterday's same hour, `import_kwh`, `export_kwh`, `gas_m3`), `outdoor[]`, `plugs[]` (`today_kwh`, `usual_kwh`, `usual_sofar_kwh`, `w[]` per hour, `uw[]` the usual power per hour), `night` (mean use 01:00–05:00, `car`) |
| `app_history_car(unit, date)` | function → JSON | Historie's Auto card for the same period: `places[]`/`ly_places[]` per place, `net_eur`/`ly_net_eur`, `buckets[]` (kWh per day or month and place), `last_home`, `last_session`, `first`, `reading_day`. `/api/history` returns it as `car` |
| `app_forecast` | zero or one | solar forecast: `fetched_at`, `today_kwh`, `rest_today_kwh` (now → midnight), `tomorrow_kwh`, `tomorrow_hours` (24 when tomorrow is complete). Optional: when it is missing or fails, the rest of the screen works and the card shows “—” |

`tests/fixture.sql` has stand-ins with exactly the columns the app reads. The real definitions belong
to your deployment.

## Configuration

All settings come from the environment. None of them is secret except the database password.

| Variable | Default | Meaning |
|---|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` | `localhost`, `5432`, `energy`, `energy_app` | database connection |
| `DB_PASSWORD` | (empty) | password of the read-only role |
| `DB_POOL_SIZE` | `2` | maximum database connections |
| `LIVE_INTERVAL` | `5` | seconds between live reads |
| `TODAY_INTERVAL` | `60` | seconds between reads of the day views |
| `BATTERY_PRICE_EUR` | (empty) | what the battery cost, for the payback bar on Geld; no bar when unset |
| `MONEY_INTERVAL` | `300` | the Geld and Meer data are re-read at most this often (they move slowly) |
| `SAVINGS_INTERVAL` | `300` | Thuis' "bespaard door de batterij" is re-read at most this often; the other day figures follow `TODAY_INTERVAL` |
| `HISTORY_MAX_AGE` | `300` | seconds a Historie answer is kept (60 for a period that is still running) |
| `SOLAR_INTERVAL` | `60` | the Zon sheet's day per string is re-read at most this often (only while the sheet is open) |
| `DETAIL_INTERVAL` | `60` | today per hour behind the other Thuis sheets: at most this often, only while such a sheet is open |
| `BATTERY_INTERVAL` | `60` | the Batterij screen's data is re-read at most this often (only while a screen asks for it) |
| `WEATHER_STATION` | (empty) | the weather station named in the outdoor and degree-day texts ("meetstation …"); "het meetstation" when unset |
| `PLUG_LABELS` | (empty) | display names, `source=Label,...`; also the plugs the status sheet expects |
| `LINK_DAY`, `LINK_PERIOD`, `LINK_MONEY`, `LINK_BATTERY`, `LINK_PLUGS`, `LINK_TECH`, `LINK_CAR` | (empty) | Grafana links per card and tab; a missing link hides it |
| `FORECAST_PLANES`, `FORECAST_LOCATION`, `FORECAST_ACCURACY` | (empty) | extra lines on the forecast's info sheet: the roof planes, the location sent to the forecast service, how accurate it was when tested; each is left out when unset |
| `TZ` | `Europe/Amsterdam` | time zone for clocks and labels |
| `PORT` | `8080` | listening port |

Example service:

```yaml
services:
  energy-app:
    image: ghcr.io/puijken/docker-energy-app:latest
    restart: unless-stopped
    environment:
      - DB_HOST=timescaledb
      - DB_PASSWORD=${ENERGY_APP_DB_PASSWORD:?set it in .env}
      - PLUG_LABELS=tv=TV,router=Router
      - LINK_DAY=https://grafana.example.com/d/day
    ports:
      - "8080:8080"
```

Put it behind your own login (a forward-auth proxy, for example). The app has no authentication of
its own. When a forward-auth session expires, the live stream fails; the page notices and offers to
log in again (the wall view reloads by itself). The web manifest is requested with credentials so the
login proxy lets it through.

### A read-only role (PostgreSQL)

```sql
CREATE ROLE energy_app LOGIN CONNECTION LIMIT 4;
ALTER ROLE energy_app SET default_transaction_read_only = on;
ALTER ROLE energy_app SET statement_timeout = '5s';
GRANT USAGE ON SCHEMA public TO energy_app;
GRANT SELECT ON app_live, app_solar_live, app_today, app_battery_savings_today, app_forecast,
                app_battery_soc_today, app_battery_summary, app_battery_efficiency TO energy_app;
GRANT EXECUTE ON FUNCTION app_history(text, date), app_history_soc(text, date), app_history_car(text, date),
                app_money(), app_contracts(), app_meer(), app_solar(), app_today_detail() TO energy_app;
-- the functions read tables the role can't, so they are SECURITY DEFINER: give each one
-- SET search_path = public, pg_temp (pg_temp last, or a caller's temporary view named like one of
-- your tables runs with the owner's rights), revoke their EXECUTE from PUBLIC, and
REVOKE TEMPORARY ON DATABASE energy FROM PUBLIC;
-- then set its password by hand, not in a file you commit
```

## Endpoints

| Path | What |
|---|---|
| `/` | the page |
| `/api/stream` | Server-Sent Events: `live` and `today` events, a comment line every 15 s |
| `/api/live`, `/api/today` | the same data as JSON (re-read at most every few seconds) |
| `/api/history?unit=day\|week\|month\|year&date=YYYY-MM-DD` | the Historie screen for that period (400 for another unit or a bad date); the page also asks for the period before the shown one in advance, so "vorige" answers from the cache |
| `/api/contracts` | the Contracten page (re-read at most every 5 minutes) |
| `/api/money` | the Geld screen (re-read at most every `MONEY_INTERVAL` seconds); the page warms it 3 s after opening, except on the wall screen |
| `/api/meer` | the Meer screen (re-read at most every `MONEY_INTERVAL` seconds) |
| `/api/battery` | the Batterij screen: today's charge level, the summary row, efficiency per band, the day's start and end (re-read at most every `BATTERY_INTERVAL` seconds) |
| `/api/solar` | the Zon sheet's day per string (re-read at most every `SOLAR_INTERVAL` seconds) |
| `/api/detail` | today per hour for the other Thuis sheets (re-read at most every `DETAIL_INTERVAL` seconds) |
| `/api/config` | links, plug labels, intervals, time zone |
| `/healthz` | 200 when the database answers, 503 otherwise (used by the image's `HEALTHCHECK`) |

## Tests

```sh
docker build -t energy-app:dev .
./smoke_test.sh energy-app:dev
```

`smoke_test.sh` starts a throwaway Postgres with `tests/fixture.sql`, runs the image against it, and
checks the page, static files, the API, the event stream, that the role cannot write, the empty
state (no measurements gives nulls, not errors) and a stopped database (`ok:false`, last values kept,
`/healthz` 503). It also runs `tests/browser_check.js` in a pinned puppeteer (headless Chromium)
image on the same Docker network: it visits every screen, opens every pop-up (`[data-sheet]`, each
contract row), steps through the Historie units and opens the wall view (`?kiosk`), and fails on any
console error, uncaught exception, failed request or HTTP error. It needs Docker and curl and takes
about 80 seconds (the browser check about a minute of that; the first run pulls a 2 GB image). CI
runs it before every push of `:latest`.

## CI

Same triggers as the other `docker-*` repos: a push to `main`, manual dispatch, and monthly on the 1st
(to pick up base-image rebuilds). Dependabot runs weekly for Docker, pip and GitHub Actions;
non-major bumps are merged automatically and then built (`dependabot-auto-merge.yml` dispatches
`build.yml`); the build's smoke test runs before anything is pushed to `:latest`.

## License

See [LICENSE](LICENSE).
