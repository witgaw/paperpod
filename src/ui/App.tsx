import { useEffect, useState } from "preact/hooks";
import { pickLanguage, translator } from "../i18n";
import { Debug } from "./Debug";
import { Desk } from "./Desk";
import { Install } from "./Install";
import { Laptop } from "./Laptop";

const route = () => window.location.hash.replace(/^#/, "");

export function App() {
  const lang = pickLanguage(navigator.language);
  const t = translator(lang);
  const [page, setPage] = useState(route());
  useEffect(() => {
    const onHash = () => setPage(route());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const back = (
    <nav>
      <a href="#home">{t("nav.back")}</a>
    </nav>
  );
  if (page === "debug") {
    return (
      <main>
        {back}
        <h1>{t("debug.title")}</h1>
        <Debug t={t} />
      </main>
    );
  }
  if (page === "desk") {
    return (
      <main>
        {back}
        <h1>{t("desk.title")}</h1>
        <Desk t={t} lang={lang} />
      </main>
    );
  }
  if (page === "laptop") {
    return (
      <main>
        {back}
        <h1>{t("laptop.title")}</h1>
        <Laptop t={t} lang={lang} />
      </main>
    );
  }
  return (
    <main>
      <img class="mascot" src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" />
      <h1>{t("app.name")}</h1>
      <p>{t("app.tagline")}</p>
      <nav class="menu">
        <a href="#laptop">{t("nav.laptop")}</a>
        <a href="#desk">{t("nav.desk")}</a>
        <a href="#debug">{t("nav.debug")}</a>
      </nav>
      <Install t={t} />
    </main>
  );
}
