import { useEffect, useState } from "preact/hooks";
import { pickLanguage, translator } from "../i18n";
import { Debug } from "./Debug";

const route = () => window.location.hash.replace(/^#/, "");

export function App() {
  const t = translator(pickLanguage(navigator.language));
  const [page, setPage] = useState(route());
  useEffect(() => {
    const onHash = () => setPage(route());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (page === "debug") {
    return (
      <main>
        <nav>
          <a href="#home">{t("nav.back")}</a>
        </nav>
        <h1>{t("debug.title")}</h1>
        <Debug t={t} />
      </main>
    );
  }
  return (
    <main>
      <h1>{t("app.name")}</h1>
      <p>{t("app.tagline")}</p>
      <nav>
        <a href="#debug">{t("nav.debug")}</a>
      </nav>
    </main>
  );
}
