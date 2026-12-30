# Truck route weather planner

Compares three truck routes against the weather each one will meet **at its arrival time**, and recommends the safest for the load.

React and TypeScript in front, Django behind. No database: a plan lives in the cache for two hours.

**Live:** https://truck-weather-routing-vxgv.onrender.com (the free server sleeps when idle, so a first visit can take up to a minute)

## Run it

```bash
cp .env.example .env        # add your TomTom key
docker compose up --build   # then open http://localhost:8080
```

Without a key, the **Sample storm** button still works. It runs an invented storm through the same planner, so every risk level can be checked on a calm day. The page always labels it as sample data.

<details>
<summary>Without Docker</summary>

```bash
cd backend && pip install -r requirements-dev.txt
TOMTOM_API_KEY=your-key python manage.py runserver

cd frontend && npm install && npm run dev   # http://localhost:5173
```

</details>

## How a plan is made

1. TomTom returns a truck route and detours to each side. The planner keeps the fastest, then the ones that overlap least with those already kept. If fewer than three are different enough, it asks for wider detours, accepts slower or more similar routes, and lastly asks for TomTom's own alternatives, before showing fewer than three.
2. Checkpoints go at mile 0, every 10, 25 or 50 miles, and at the destination. Each stands for the road halfway to its neighbours, so the miles always add up to the route.
3. Each arrival time comes from TomTom's own drive time along the route.
4. Open-Meteo gives the hourly forecast. Rain and snow totals are stamped at the end of their hour, so a 2:20 PM arrival reads the 3:00 PM value.
5. The risk and load rules set a level, and the routes are ranked.

| To read | Start here |
| --- | --- |
| Risk and load rules | [`backend/planner/domain/risk.py`](backend/planner/domain/risk.py) |
| Ranking | [`backend/planner/domain/ranking.py`](backend/planner/domain/ranking.py) |
| Reading a forecast at a moment | [`backend/planner/domain/forecast.py`](backend/planner/domain/forecast.py) |
| Putting it together | [`backend/planner/services/plan.py`](backend/planner/services/plan.py) |
| Heatmap data, and drawing it | [`corridor.py`](backend/planner/domain/corridor.py), [`heatmap.ts`](frontend/src/map/heatmap.ts) |

## Decisions where the brief was open

| Question | Decision |
| --- | --- |
| No Travel is not in the ranking | One No Travel checkpoint blocks a route. If all three are blocked, the app says not to depart. |
| A forecast is missing | It counts as Unknown, never Low. A route with over 10% unknown miles is not recommended. |
| Several conditions at once | The worst of wind, rain and snow sets the level. |
| Values on a boundary | A level starts at its lower bound, so 0.25 in/hr of rain is High. No Travel for rain and snow is "more than", so exactly 1.00 in/hr stays Severe. |
| Sustained wind or gusts | Sustained wind sets the level. Gusts of 45 mph or more are shown as a warning. |
| Balancing risk and time | The brief's order is followed, and the extra time is always shown. Average risk is compared to two decimals. |
| Load or truck weight | The risk rules use the load. Routing uses the load plus an assumed 35,000 lb empty truck. |
| Whose clock | Departure is local to the origin. Each checkpoint shows its own local time. |
| Where the slider starts | Hour 0 is the departure, so the heatmap covers the trip. |

## Keeping it fast

- Planning starts when both places are chosen, while the driver checks the load and time. Compare then shows an answer that is often already there.
- TomTom is asked for the main route and four detours at the same moment, not one after another. Five a second is its limit, so later requests wait their turn. Routes arrive encoded, at about a quarter of the size.
- What the server just worked out stays in its memory. Redis is the copy that survives a restart.
- The route answer and the heatmap are separate requests, so the recommendation shows first. Each plan's `Server-Timing` header shows where its time went.
- All 49 hours of the heatmap arrive at once, one digit per cell. The slider then only repaints a small canvas, which the graphics card smooths, and never calls the server.
- The slider's position lives outside React state, so dragging does not re-render the page.
- Forecasts are read within a mile of each checkpoint, because a mountain road and the ridge beside it can differ, and cached in Redis for 30 minutes. If the weather service fails, one up to six hours old is used and labelled.
- Open-Meteo's free limit counts per address, and a free host shares its address with other apps. If the server is refused, the visitor's browser fetches the forecast and the server does the rest.
- A search never needs more than 500 forecast lookups, which stays under Open-Meteo's free limit of 600 a minute. Trips too long for the chosen interval use the next wider one, and the page says so.

## Known limits

- Contiguous United States only, and departures within 7 days.
- Drive times leave out rest breaks.
- Each address can read 600 forecasts a minute for free, and a cross-country trip needs up to 500. Two of those within a minute can ask the driver to wait.
- The sample trip follows real truck roads recorded from TomTom, through Kansas City and Sioux Falls so the three routes meet different weather. Its storm is invented.

## Checks

```bash
cd backend && pytest && ruff check .
cd frontend && npm test && npm run lint && npm run build
python manage.py check_services   # calls TomTom, Open-Meteo and the cache with your real key
```

The tests cover every threshold just below, at and above its boundary, each ranking rule in turn, arrival times across time zones and midnight, and missing data.

## Use of AI

Built with an AI coding assistant, working from an architecture plan that was reviewed and corrected before any code was written.

## Credits

Weather by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Routes by [TomTom](https://www.tomtom.com/). Map by [OpenFreeMap](https://openfreemap.org/), © OpenMapTiles, data from OpenStreetMap. City names from [GeoNames](https://www.geonames.org/) (CC BY 4.0).
