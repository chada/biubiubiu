import { type ReactNode, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useI18n } from "@/lib/i18n";
import {
  COMMIT,
  RELEASES_URL,
  VERSION,
  compareVersions,
  fetchLatestRelease,
  type LatestRelease,
} from "@/lib/version";

type Check = { state: "checking" } | { state: "failed" } | { state: "done"; latest: LatestRelease };

/** The running version, and whether upstream has published a newer release. */
export function VersionCard() {
  const { t } = useI18n();
  const [check, setCheck] = useState<Check>({ state: "checking" });

  useEffect(() => {
    // The admin's browser asks GitHub directly; the Worker makes no outbound calls for this.
    const controller = new AbortController();
    fetchLatestRelease(controller.signal)
      .then((latest) => setCheck(latest ? { state: "done", latest } : { state: "failed" }))
      .catch(() => {
        if (!controller.signal.aborted) setCheck({ state: "failed" });
      });
    return () => controller.abort();
  }, []);

  let status: ReactNode;
  if (check.state === "checking") {
    status = <span className="text-muted-foreground">{t("settings.version.checking")}</span>;
  } else if (check.state === "failed" || compareVersions(VERSION, check.latest.version) === null) {
    status = <span className="text-muted-foreground">{t("settings.version.unknown")}</span>;
  } else {
    const order = compareVersions(VERSION, check.latest.version)!;
    if (order > 0) {
      status = (
        <span className="text-muted-foreground">
          {t("settings.version.ahead", { version: check.latest.version })}
        </span>
      );
    } else if (order === 0) {
      status = <span className="text-muted-foreground">{t("settings.version.upToDate")}</span>;
    } else {
      status = (
        <>
          <Badge>{t("settings.version.available", { version: check.latest.version })}</Badge>
          <a
            href={check.latest.url}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            {t("settings.version.notes")}
          </a>
        </>
      );
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("settings.version.title")}</CardTitle>
        <CardDescription>{t("settings.version.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <code className="bg-muted px-1.5 py-0.5 rounded">
            v{VERSION}
            {COMMIT && <span className="text-muted-foreground"> ({COMMIT})</span>}
          </code>
          {status}
        </div>
        <a href={RELEASES_URL} target="_blank" rel="noreferrer" className="text-xs underline underline-offset-2">
          {t("settings.version.allReleases")}
        </a>
      </CardContent>
    </Card>
  );
}
