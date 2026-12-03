# E-AFDA engineering guidelines

## Platform and references

- This app uses **Expo**, **React Native**, **NativeWind**, **Zustand**, and **TanStack React Query**.
- Expo APIs, configuration, and workflows change between releases. Before changing Expo-related code, read the exact [Expo SDK 57 documentation](https://docs.expo.dev/versions/v57.0.0/).
- Prefer Expo-compatible libraries and patterns. Do not introduce React Native native-module setup or platform-specific code unless it is necessary and supported by Expo SDK 57.

## Project architecture

- Organize app code by feature, not by technical file type. The top-level `features/` directory contains one folder per product domain, such as `auth`, `onboarding`, `profile`, or `settings`.
- Each feature owns its API/query functions, components, hooks, screens, types, query keys, and feature-specific constants. Use this baseline structure for every feature:

  ```text
  features/
  └── auth/
      ├── api/
      ├── components/
      │   ├── forms/
      │   ├── dialogs/
      │   └── ...
      ├── hooks/
      ├── screens/
      ├── constants.ts
      ├── types.ts
      └── feature-keys.ts
  ```

- Under `components/`, group related components into descriptive folders such as `forms/`, `dialogs/`, `lists/`, or `cards/`. Avoid a large flat components directory; each folder should make its purpose immediately clear.
- `feature-keys.ts` owns the feature's stable TanStack React Query key factories. `types.ts` contains types shared within that feature, and `constants.ts` contains feature-specific constants.
- Put reusable, feature-agnostic primitives in shared locations such as `components`, `hooks`, `lib`, and `types`; do not move code to shared folders prematurely.
- Keep route files thin: they should compose a feature screen and handle route-specific parameters, rather than contain business logic.
- Use clear boundaries: UI components render and emit events; hooks coordinate UI behavior; query modules handle server data; Zustand stores only client/global state.

## State and server data

- Use **TanStack React Query** for asynchronous server state: fetching, caching, mutations, invalidation, loading, and error states.
- Use **Zustand** for small, durable client-side state shared across distant parts of the app, such as session preferences or UI state. Do not duplicate React Query data in Zustand.
- Keep component-local state in React state when it does not need to be shared.
- Give query keys a stable, feature-scoped structure and invalidate or update the relevant queries after mutations.

## Styling and theme

- Use **NativeWind** utility classes for ordinary styling. Keep class names readable and avoid one-off inline style objects unless a runtime-computed value or unsupported style requires them.
- When a third-party or navigation component does not expose a `className` prop, adapt it with NativeWind's `styled()` function rather than abandoning semantic utility classes. Map class-name props to the component's style props explicitly. For example, navigation stacks can map `headerTitleClassName`, `headerClassName`, and `contentClassName` to their corresponding `screenOptions` style fields.

  ```tsx
  const StyledStack = styled(Stack, {
    headerTitleClassName: "screenOptions.headerTitleStyle",
    headerClassName: "screenOptions.headerStyle",
    contentClassName: "screenOptions.contentStyle",
  });

  <StyledStack
    contentClassName="bg-background"
    headerClassName="bg-background"
    headerTitleClassName="text-foreground"
    screenOptions={{
      animation: languageInfo.isRTL ? "ios_from_left" : "ios_from_right",
      gestureDirection: "horizontal",
      headerShadowVisible: false,
    }}
  />;
  ```

- Keep `styled()` adapters close to the integration they support or place broadly reused adapters in a shared navigation/UI module. Do not repeat the same mappings throughout screens.
- Define design tokens centrally for colors, spacing, typography, radii, and shadows. Components must consume semantic tokens (for example, `bg-background`, `text-foreground`, `bg-primary`) rather than hard-coded colors.
- Support light and dark appearance through semantic theme tokens. Do not scatter conditional color checks through feature components.
- Respect the device color scheme by default and persist an explicit user theme preference only when the product provides a theme setting.
- Verify sufficient contrast, visible focus/pressed states, and accessible text sizing in both themes.

## Internationalization (i18n)

- All user-facing text must be translatable. Do not hard-code display strings in screens or reusable components.
- Keep translations in locale files grouped by feature or namespace, with stable descriptive keys. Use keys for meaning, not English sentences.
- Use the active locale for pluralization, interpolation, dates, times, numbers, currency, and text direction. Do not concatenate translated fragments to form sentences.
- Supply a complete default locale and a deliberate fallback strategy. Keep locale identifiers consistent with BCP 47 language tags (for example, `en`, `fa-AF`).
- Design layouts to tolerate longer translated text, dynamic type, and right-to-left languages where applicable.

## Quality expectations

- Use TypeScript types at module boundaries; avoid `any` unless there is a documented, unavoidable reason.
- Build accessible controls: labels, roles, touch targets, and meaningful error/loading/empty states are part of the feature.
- Keep changes focused, run the relevant checks, and add or update tests when behavior changes.
