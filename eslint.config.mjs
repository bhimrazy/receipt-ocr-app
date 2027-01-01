import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const unprintable = [
  {
    selector: "MemberExpression[object.name='Cause'][property.name='pretty']",
    message:
      "It prints an error's cause, which can hold query values or receipt text. Log errorFields(Cause.squash(cause)) instead.",
  },
  {
    selector:
      "ClassDeclaration[superClass.callee.object.name='Data']:has(TSPropertySignature[key.name='cause'])",
    message:
      "An uncaught error prints its cause. Extend TaggedErrorWithCause (packages/core/src/errors.ts) instead.",
  },
];

const config = [
  {
    ignores: [
      "**/.next/**",
      "**/node_modules/**",
      "**/dist/**",
      "**/.turbo/**",
      "packages/bench/results/**",
      "packages/email/src/generated.ts",
      "apps/web/playwright-report/**",
      "apps/web/test-results/**",
      "apps/web/next-env.d.ts",
      ".research/**",
    ],
  },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    // The Next plugin only needs to know where the app lives (monorepo root is not apps/web).
    settings: { next: { rootDir: "apps/web/" } },
  },
  {
    // Fetch-on-mount in members-manager trips this; warn until it moves to a data-fetching pattern.
    rules: { "react-hooks/set-state-in-effect": "warn" },
  },
  {
    // Server packages have no React; Effect's `Service.use(...)` is not a hook.
    files: ["packages/{ai,bench,calendar,core,db,email,storage}/**"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
  {
    files: ["packages/core/src/**", "apps/web/{app,components,lib}/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...unprintable,
        {
          selector: "MemberExpression[object.name='Effect'][property.name=/^run/]",
          message:
            "Use the app's runtime. Outside it, a blank OCR_DAILY_CAP would read as no cap: add Effect.provide(EnvConfigLive) and list the file in eslint.config.mjs.",
        },
      ],
    },
  },
  {
    // These provide EnvConfigLive themselves.
    files: ["apps/web/lib/billing.ts", "packages/core/src/backups/cli.ts"],
    rules: { "no-restricted-syntax": ["error", ...unprintable] },
  },
];

export default config;
