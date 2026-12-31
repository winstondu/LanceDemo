# Lance prototype

A demo of the Lance hotel operations app: supervisors assign rooms on a live floor plan, and staff do the work on their phones.

- **App:** https://lance.winstondu.com
- **Admin console:** https://lance-admin.winstondu.com (password `winstonlance`): sign-ins, resets and a view of all data

## Try it

Open the app in two or more browser tabs. Nothing is stored in the browser, so each tab is its own phone, and reloading a tab gives a new one.

**Sign-ins:** admin `winston@lance.live` / `lance`. Staff PINs: Jordan (supervisor) `4444`, Priya (housekeeper) `2222`, Maya (housekeeper) `1111`, Sam (maintenance) `5555`. The rest are in the app's Demo menu and [docs/DEMO_DATA.md](docs/DEMO_DATA.md).

## Core flows

1. **Set up a phone:** choose **Bind a new property**, log in as the admin, pick Demo Hotel, then log out. The tab is now a phone of that hotel.
2. **Assign on the map:** sign on as Jordan, open the map, tap **Assign**, pick Priya and tap room 207. Her workload updates, and limits are enforced with a "Can't assign" reason.
3. **Do the work:** in another tab, sign on as Priya. Room 207 is in My work; start and complete the clean, and Jordan's map updates live.
4. **Join as new staff:** on a fresh tab, choose **Bind a new property**, then **Sign up and bind this phone**. Show the request code to the admin, who approves it under **Approve a request**; then create a PIN.
5. **Use a code from the admin:** the admin creates the account first and passes on a code. On any tab, bound or not, the new person chooses **I have a code** and creates a PIN; no approval is needed. If that set up a new phone, the bell on the admin panel shows a notification to answer with **Ok** or **Revoke**. Under **Review codes** the admin sees every code issued and can revoke any of them.

Everyone shares the same data. **Reset demo** in the app's Demo menu, or the admin console, puts it back.

## More

[PROPOSED.md](PROPOSED.md) describes the behaviour, [TECH_PLAN.md](TECH_PLAN.md) the design, [docs/DEV.md](docs/DEV.md) how to run, test and deploy, and [VERIFICATIONS.md](VERIFICATIONS.md) what was tested.
