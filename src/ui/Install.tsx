import { useEffect, useState } from "preact/hooks";
import {
  canPromptInstall,
  isInstalled,
  isIos,
  onInstallChange,
  promptInstall,
} from "../adapters/install";
import { loadSettings, saveSettings } from "../adapters/storage";
import type { MessageKey } from "../i18n";

const HINT_KEY = "paperpod.installHint";

/** Home screen: an Install button where the browser offers one, a one-time hint on iOS. */
export function Install({ t }: { t: (key: MessageKey) => string }) {
  const [canPrompt, setCanPrompt] = useState(canPromptInstall);
  const [hintDismissed, setHintDismissed] = useState(
    () => loadSettings(HINT_KEY, { dismissed: false }).dismissed,
  );
  useEffect(() => onInstallChange(() => setCanPrompt(canPromptInstall())), []);

  if (isInstalled()) return null;
  if (canPrompt) {
    return (
      <button type="button" class="secondary install" onClick={() => void promptInstall()}>
        {t("install.button")}
      </button>
    );
  }
  if (isIos() && !hintDismissed) {
    return (
      <div class="install-hint" data-stat="install-hint">
        <p>{t("install.iosHint")}</p>
        <button
          type="button"
          class="secondary"
          onClick={() => {
            saveSettings(HINT_KEY, { dismissed: true });
            setHintDismissed(true);
          }}
        >
          {t("install.dismiss")}
        </button>
      </div>
    );
  }
  return null;
}
