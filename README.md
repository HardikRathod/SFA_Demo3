# Fieldline Admin

The Admin module uses React, FastAPI, and PostgreSQL. React and the API share the field definitions in `src/admin-masters.json`.

## Run locally

Start Docker Desktop, then run:

```powershell
docker compose -p fieldline-demo3 up --build -d --wait
```

Open [Fieldline](http://127.0.0.1:4180/) and sign in with your saved user name or email and password. FastAPI serves the React build and provides [interactive API documentation](http://127.0.0.1:4180/docs). PostgreSQL data persists in the Compose volume when the containers stop.

For frontend development, keep Compose running and run `npm.cmd run dev` on Windows. Vite proxies `/api` to the local FastAPI service.

The stack binds to the local machine. User and role records manage assignments and menu permission settings. Sign-in uses the password stored in User Master. Menu and data-scope authorization require separate enforcement. Accounts configured for Mobile OTP or Email OTP require an OTP integration before they can sign in. Records from the browser-storage demo remain in the original browser and are not imported automatically.

## Deploy from GitHub to Vercel

Import `HardikRathod/SFA_Demo3` into Vercel using the repository root and `main` as the production branch. The repository configuration builds React and serves it from the FastAPI application.

Set `DATABASE_URL` in Vercel to a hosted PostgreSQL connection string before deploying. Use a separate database for previews if you enable them. The database hostname in the local Compose configuration is only reachable inside Docker.

After the first healthy deployment to a new database, run `python -m backend.bootstrap_admin` from a local shell connected to that same PostgreSQL database to create the first administrator. Verify the deployment at `/api/health` and sign in with that account.

## Navigation

The sidebar reads active modules and menus from PostgreSQL. Menu Master controls each label, display order, status, and page route. A menu appears when its module is active and its route points to an available Admin page. The first startup after this change adds missing Admin routes once and preserves existing menu records. Subsequent starts preserve edits and removals. If every menu is hidden, sign in first and then use the API docs to re-enable a module and menu.

## Branch locations

Branch / Site Master accepts latitude and longitude directly. To enable the Google Maps picker and address search, set a browser-restricted `GOOGLE_MAPS_BROWSER_KEY` with Maps JavaScript API and Geocoding API enabled. Set `GOOGLE_MAPS_MAP_ID` to a map ID for the branch pin. Pass these variables to Docker Compose through the shell or a local `.env` file. [Google Maps JavaScript API setup](https://developers.google.com/maps/documentation/javascript/load-maps-js-api)

## First sign-in on a new database

If no active password sign-in account exists, create the first administrator interactively with `docker compose -p fieldline-demo3 exec app python -m backend.bootstrap_admin`. Use the resulting email and password to sign in.
