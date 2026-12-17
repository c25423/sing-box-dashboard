import { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

import { createServerId, normalizeServerUrl, type Server } from "@/api/config";
import { DaemonApi } from "@/api/daemon";
import { useDiagnosedConnectError } from "@/app/connectError";
import type { AccentPreference, ThemePreference } from "@/app/context";
import { LanguageSelect, useI18n, type Translate } from "@/app/i18n";
import { Brand } from "@/components/shared/Brand";
import {
  ReachabilityIndicator,
  useServerReachability,
} from "@/components/shared/ReachabilityIndicator";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { guessApiBaseUrl } from "@/lib/connectivity";
import { checkServerReachable } from "@/lib/reachability";
import { AccentPicker, AppearanceSelect, SecretInput } from "./SettingsView";

const CONNECT_TIMEOUT_MS = 8000;
const AUTODETECT_TIMEOUT_MS = 8000;

async function testConnection(
  server: Server,
  language: string,
  signal: AbortSignal,
  t: Translate,
): Promise<void> {
  const api = new DaemonApi(server, language);
  for await (const _ of api.client.subscribeServiceStatus({}, { signal })) {
    void _;
    return;
  }
  throw new Error(t("Stream ended without a status message"));
}

export function SetupView(props: {
  onCreate: (server: Server) => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  accent: AccentPreference;
  onAccentChange: (accent: AccentPreference) => void;
}) {
  const { t, language } = useI18n();
  const nameId = useId();
  const urlId = useId();
  const secretId = useId();

  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<{ message: string; url: string } | null>(null);
  const errorDetail = useDiagnosedConnectError(error?.message ?? null, error?.url ?? "");
  const reachability = useServerReachability(url, secret);
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const candidate = guessApiBaseUrl(location.href);
    if (candidate === null) {
      return;
    }
    const normalized = normalizeServerUrl(candidate);
    if (normalized === "") {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AUTODETECT_TIMEOUT_MS);
    void checkServerReachable(normalized, "", language, controller.signal)
      .then((reachable) => {
        if (reachable) {
          setUrl((current) => (current === "" ? normalized : current));
        }
      })
      .finally(() => clearTimeout(timer));
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [language]);

  const normalizedUrl = normalizeServerUrl(url);
  const valid = normalizedUrl !== "";
  const urlInvalid = url.trim() !== "" && !valid;

  const submit = async () => {
    if (!valid || connecting) {
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setConnecting(true);
    setError(null);
    try {
      const server: Server = {
        id: createServerId(),
        name: name.trim(),
        url: normalizedUrl,
        secret,
      };
      await Promise.race([
        testConnection(server, language, controller.signal, t),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(
              new Error(
                t("Connection timed out after {seconds} seconds", {
                  seconds: CONNECT_TIMEOUT_MS / 1000,
                }),
              ),
            );
          }, CONNECT_TIMEOUT_MS);
        }),
      ]);
      if (mountedRef.current) {
        props.onCreate(server);
      }
    } catch (connectError) {
      if (mountedRef.current) {
        setError({
          message: connectError instanceof Error ? connectError.message : String(connectError),
          url: normalizedUrl,
        });
      }
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      if (mountedRef.current) {
        setConnecting(false);
      }
    }
  };

  return (
    <div className="flex min-h-(--app-height) w-full flex-col overflow-y-auto bg-muted/30 pt-[calc(1.5rem+env(safe-area-inset-top,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pl-[calc(1rem+env(safe-area-inset-left,0px))]">
      <Card className="mx-auto my-auto w-full max-w-md gap-5">
        <CardHeader className="pb-0">
          <Brand />
        </CardHeader>

        <CardContent className="space-y-4">
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor={nameId}>{t("Name")}</Label>
              <Input
                id={nameId}
                value={name}
                placeholder={t("Optional")}
                disabled={connecting}
                onChange={(event) => setName(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={urlId}>{t("URL")}</Label>
              <Input
                id={urlId}
                dir="ltr"
                value={url}
                placeholder={t("Required")}
                disabled={connecting}
                aria-invalid={urlInvalid || undefined}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setError(null);
                }}
                className="font-mono"
              />
              {urlInvalid ? (
                <p className="px-1 text-xs leading-4 text-destructive">
                  {t("Enter a valid http:// or https:// URL")}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={secretId}>{t("Secret")}</Label>
              <SecretInput
                id={secretId}
                value={secret}
                placeholder={t("Optional")}
                disabled={connecting}
                onChange={(value) => {
                  setSecret(value);
                  setError(null);
                }}
              />
            </div>

            {error === null ? (
              <ReachabilityIndicator reachability={reachability} url={url} />
            ) : null}

            {errorDetail !== null ? (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" />
                <AlertDescription className="break-words text-destructive">
                  {errorDetail}
                </AlertDescription>
              </Alert>
            ) : null}

            <Button
              type="submit"
              className="w-full"
              disabled={!valid || connecting}
            >
              {connecting ? <Loader2 className="size-4 animate-spin" /> : null}
              <span>{connecting ? t("Connecting...") : t("Connect")}</span>
            </Button>
          </form>
        </CardContent>

        <CardFooter className="flex-col items-stretch gap-2.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-muted-foreground">{t("Appearance")}</span>
            <AppearanceSelect value={props.theme} onChange={props.onThemeChange} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-muted-foreground">{t("Theme")}</span>
            <AccentPicker value={props.accent} onChange={props.onAccentChange} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-muted-foreground">{t("Language")}</span>
            <LanguageSelect />
          </div>
        </CardFooter>
      </Card>
    </div>
  );
}
