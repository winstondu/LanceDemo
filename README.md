# Lance prototype

A demo of the Lance hotel operations app. Supervisors assign rooms on a live floor plan, and housekeepers and maintenance staff do the work on their phones. It is a React Native (Expo) app exported for the web, with its backend on one Cloudflare Worker.

- **App:** https://lance.winstondu.com
- **Demo admin console:** https://lance-admin.winstondu.com (password `winstonlance`)

## Try it

**Sign-ins:** the app admin is `winston@lance.live` / `lance`. Staff sign on with a PIN, for example Jordan (supervisor) `4444` and Priya (housekeeper) `2222`. Everyone else, and which room shows what, is in [docs/DEMO_DATA.md](docs/DEMO_DATA.md).

**Two phones side by side:** open the app in two tabs. The app stores nothing in the browser, so each tab is a separate phone. Reloading a tab makes it a new phone.

1. In each tab, choose **Bind a new property**, log in as the admin, choose Demo Hotel, then log out. The tab is now a phone of that hotel.
2. Sign on as Jordan in one tab and Priya in the other.
3. As Jordan, open the map, choose **Assign**, pick Priya and tap room 207. It appears on Priya's phone.

Everyone using the site shares the same data. **Reset demo** in the app's Demo menu puts it all back and returns every phone to the first screen. The admin console also has smaller resets.

## Develop

Needs Node 22.

```sh
npm install
npm run dev         # http://127.0.0.1:8787, console at http://lance-admin.localhost:8787
npm run typecheck
npm test
npm run e2e         # browser checks against a fresh local stack
npm run deploy      # needs Cloudflare credentials
```

[docs/DEV.md](docs/DEV.md) has the details, including the credentials and Cloudflare's free daily limits. Don't run the browser checks against the live site repeatedly: they reset the demo and can use up those limits.

## Documents

| Read | For |
|---|---|
| [ORIGINAL.md](ORIGINAL.md), [PROPOSED.md](PROPOSED.md) | what the app does |
| [TECH_PLAN.md](TECH_PLAN.md) | how it is designed |
| [docs/CONTRACT.md](docs/CONTRACT.md) | the API and the rules shared by all parts |
| [VERIFICATIONS.md](VERIFICATIONS.md) | what was tested, and what was not |
