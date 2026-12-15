import { pickLanguage, translator } from "../i18n";

export function App() {
  const t = translator(pickLanguage(navigator.language));
  return (
    <main>
      <h1>{t("app.name")}</h1>
      <p>{t("app.tagline")}</p>
    </main>
  );
}
