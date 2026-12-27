# docker-energy-app

A small, read-only web app (installable as a PWA) for a home energy system with solar panels, a home
battery, a smart meter and smart plugs. It answers two questions at a glance: *what is the house
doing now* and *how did today go*. The interface is in Dutch.

It is built for daily use on a phone, a tablet and a wall screen. Analysis stays in Grafana; every
card can link to the matching Grafana dashboard.

## What it shows

Five tabs (Thuis, Batterij, Historie, Geld, Meer) and a page per subject under them. Back returns to the
screen you came from, at the height you left it. A number opens a pop-up; a chart answers to a tap or a
sideways slide with the value under your finger (a mouse gets the same label by hovering). Every pop-up and
page has the same shape: the value, one line, a chart, a few facts, and "Hoe berekend" (method, caveats,
source and the Grafana link), closed until tapped. A pop-up closes by pulling it down.

### Thuis

- **The flow picture:** who feeds whom, live: sun on top, grid left, house right, battery at the bottom, one
  line per pair (`app_live.flow_*_w`) in the colour of its source (yellow = sun, red = grid, purple =
  battery). Each circle has the power now, large, and small under it today's kWh (sun, house), today's import
  and export (grid) or the charge level and temperature (battery). Gas today sits top left, the outdoor
  temperature top right. Sun, grid, house and gas open today per hour; the battery opens its own screen.
- **Vandaag, four tiles:** the share of the sun used yourself, the bill so far, tomorrow's solar forecast,
  and what the smart plugs draw now.
- One line appears only when there is something to say: old numbers, or a full battery while solar goes to
  the grid.

### Batterij

Charge level (green, amber, red) and temperature, what is available above the lower limit and what the
battery does now. One chart, for today or the last 30 days: the charge level on top, charging (up) and
discharging (down) under it. Pages: **Rendement** (what reaches the house directly and through the battery,
the losses, and the efficiency per power band) and **Gezondheid** (state of health, capacity, full cycles).

### Historie

One day, week, month or year at a time (‹ › to page), against the same period last year; while a period still
runs, last year is counted up to the same day. One list: house use, generated, import, gas, the battery, own use
of the sun, self-sufficiency, the bill and the car. Tap a row and the chart shows it; "Meer over …"
opens the details (running totals, the bill by part, gas against degree days, places the car charged).
The legend under the car's chart is a filter: tap thuis, werk or onderweg to leave it out; the value, the change and the row follow.

**Huis | Stekkers** at the top switches the same screen to the smart plugs: all together (stacked) and each on its own,
with what they cost at the price of the day and their share of the house. A plug's pop-up and the Stekkers page link to it.

### Geld

This month and this year, the bill per month against last year, what the battery saved (calculated; with
`BATTERY_PRICE_EUR` set, a payback bar), and this year at the 2027 rules next to the real bill. From the end
of net metering that last row becomes what the end of it costs. Page: **Contracten**, every contract with
its prices and what each term cost. Read-only.

### Meer

A menu: **Stekkers** (each plug now, today and per year), **Basislast** (the house's mean power between 01:00
and 05:00, per night and per month; nights with the car charging are left out), **Zonrecords**, Contracten,
**Status** (every source with when it last reported, and the warnings), **Uitleg** (a glossary), the wall view
and Grafana. The dot at the top right of every screen is the status at a glance; tap it for the page.

### Comparing in Historie

"Vergelijk met" chooses the year the percentages, the grey line and the details compare with; it starts on the year before
(`/api/history?…&back=N`, N years). A value the other year has for only part of the days says "niet compleet" instead of a change.

"Meer waarden" turns the rows into tick boxes: everything ticked is drawn on one time axis, with a strip per unit (kWh, %, m³, €),
never two scales in one chart. Two or more rows in a strip are lines, one is bars. Costs and battery have no figures per hour.

### On a tablet or a computer

From 700 px the screens fill the width and show in place what a phone keeps behind a tap. Thuis: today's battery,
sun, house use and plugs next to the flow picture. Batterij: today and 30 days side by side, efficiency and health
under them. Historie: the details of the chosen row under its chart. Geld: this year, this month, the 2027 rules, savings and contracts.
Meer: the plugs, records, base load and status themselves. Stekkers: a chart per plug. "Hoe berekend" opens there as a
pop-up instead of unfolding in the card. It is the same page: in `index.html`,
`.n` marks what only a phone shows and `.w` what only a wider screen does.

### Wall view

At `/?kiosk`: always dark, large numbers, a clock, a small shift every minute against burn-in, dimmed at
night, and a screen wake lock. Without fresh data (over 30 s) it dims, the lines stop and
"verouderd · HH:MM" shows under the clock, so old numbers never read as live.

The screens switch by the address's `#hash` (`#batterij`, `#stekkers`); each screen's data is fetched only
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
  state), `home.js` (Thuis), `sheets.js` (one maker per subject, shown as a pop-up or as a page), `history.js`, `screens.js` (Geld,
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
| `app_history_plugs(unit, date, years back)` | function → JSON | the smart plugs for the same period: `plugs[]` (`name`, `first` day seen, `kwh`, `eur`, `per_day_kwh`, `max_kwh`, `max_day`, `ly_kwh`), oldest first because their colours follow that order; `all` (the same, together), `first`, `first_hour`, `buckets[]`/`ly_buckets[]` (`t`, `kwh` per plug). `/api/history` returns it as `plugs`; when it fails the rest of Historie works |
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
