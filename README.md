# Lance prototype

The Lance hotel operations app as an Expo web app on one Cloudflare Worker.

- App: https://lance.winstondu.com
- Demo admin console: https://lance-admin.winstondu.com

| Read | For |
|---|---|
| [ORIGINAL.md](ORIGINAL.md), [PROPOSED.md](PROPOSED.md) | what the app does |
| [TECH_PLAN.md](TECH_PLAN.md) | the plan |
| [docs/CONTRACT.md](docs/CONTRACT.md) | what every part codes against, and who owns which files |
| [docs/DEV.md](docs/DEV.md) | run, test, deploy |
| [VERIFICATIONS.md](VERIFICATIONS.md) | acceptance checks |

```sh
npm install
npm run dev        # http://127.0.0.1:8787, admin console http://lance-admin.localhost:8787
npm run typecheck
npm test
npm run deploy
```
