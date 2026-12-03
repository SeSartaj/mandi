# Mandi Mobile

Mandi Mobile is an Expo and React Native companion for the Mandi inspection system. It reuses the multilingual navigation, theme, and UI foundation from [E-AFDA](https://github.com/TajMohammadSalemi/E-AFDA), cloned at commit `d6a5d64`, and adapts it to Mandi's Django REST API.

## Current scope

- Sign in with a Mandi employee account and keep the API token on device.
- Search establishments, view their location and inspection counts, and open establishment details.
- Review available checklists, recent inspection submissions, and an establishment's submission history.
- Use ODK Collect to complete field forms; Mandi shows submissions after they synchronize through ODK Central.
- English, Dari, and Pashto interface translations, with RTL layout support inherited from the source app.

Field form entry remains in ODK Collect. The mobile app currently reads checklist and submission data from Mandi; it does not create or approve inspection submissions.

## Configure and run

1. Install Node.js compatible with the repository's Expo SDK and Android Studio or an iOS simulator.
2. Copy `.env.example` to `.env.local` and set `EXPO_PUBLIC_API_URL` to the Mandi API base URL, including `/api/v1`.
   - Android emulator: `http://10.0.2.2:8000/api/v1`
   - iOS simulator: `http://localhost:8000/api/v1`
   - Physical device: use a Mandi host address reachable from the device, such as `http://192.168.1.20:8000/api/v1`.
3. Install dependencies and start Expo:

   ```sh
   npm install
   npx expo start
   ```

The Mandi API requires a reachable server and an active employee account. The app uses `POST /auth/login/`, `GET /auth/me/`, and the establishments, checklists, and submissions endpoints under `/api/v1/`.

## Source and license

This app began as the `mobile-app/` directory of E-AFDA, commit `d6a5d64`. The original project license and source documentation are retained in this directory. Mandi-specific feature code lives under `src/features/auth`, `src/features/establishments`, and `src/features/inspections`.
