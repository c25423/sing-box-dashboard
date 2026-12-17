import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, Info, Loader2, Route } from "lucide-react";

import { formatRelativeTime } from "@/api/format";
import { useStream } from "@/api/stream";
import { useApi, useIsMobile, useNow } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useI18n } from "@/app/i18n";
import { SecretInput } from "@/components/shared/SecretInput";
import { StreamStates } from "@/components/shared/StreamBanner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  OpenConnectAuthChallenge,
  OpenConnectAuthForm,
  OpenConnectAuthFormField,
  OpenConnectTunnelInfo,
} from "@/gen/daemon/started_service_pb";
import {
  DataRow,
  StatusDot,
  ToneBadge,
  ToolListSurface,
  ToolSection,
  ToolsPageHeader,
  type SemanticTone,
} from "./ToolsView";

const STATE_TONES: Record<string, SemanticTone> = {
  connecting: "medium",
  "auth-pending": "bad",
  connected: "good",
  error: "bad",
};

const EMPTY_SELECT_VALUE = "__empty__";

function encodeSelectValue(value: string): string {
  return value === "" ? EMPTY_SELECT_VALUE : `v:${value}`;
}

function decodeSelectValue(value: string): string {
  return value === EMPTY_SELECT_VALUE ? "" : value.slice(2);
}

export function OpenConnectView(props: { tag: string }) {
  const api = useApi();
  const { t } = useI18n();
  const status = useStream(api.openConnect);
  const endpoint = status.data.endpoints.find((entry) => entry.endpointTag === props.tag);
  const authChallenge = endpoint?.state === "auth-pending" ? endpoint.authChallenge : undefined;

  const endpointError = endpoint?.error ?? "";
  useEffect(() => {
    if (endpointError !== "") {
      showError(endpointError);
    }
  }, [endpointError]);

  const challengeError = authChallenge?.error ?? "";
  useEffect(() => {
    if (challengeError !== "") {
      showError(challengeError);
    }
  }, [challengeError]);

  const stateTone = endpoint ? (STATE_TONES[endpoint.state] ?? "neutral") : "neutral";

  return (
    <div className="flex w-full flex-col gap-6">
      <ToolsPageHeader
        title={
          status.data.endpoints.length > 1 && props.tag !== ""
            ? `OpenConnect: ${props.tag}`
            : "OpenConnect"
        }
      />

      <StreamStates
        snapshot={status}
        loaded={status.data.loaded}
        empty={!endpoint}
        emptyIcon={Route}
        emptyMessage={t("Endpoint not found")}
      />

      {endpoint && (
        <div className="flex flex-col gap-6">
          {endpointError !== "" && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertDescription className="break-words text-destructive">
                {endpointError}
              </AlertDescription>
            </Alert>
          )}

          <ToolSection title={t("Status")}>
            <ToolListSurface>
              <DataRow
                label={t("State")}
                value={
                  <ToneBadge tone={stateTone}>
                    <StatusDot tone={stateTone} className="size-1.5" />
                    {endpoint.stateText}
                  </ToneBadge>
                }
              />
              {endpoint.state === "connected" && endpoint.tunnelInfo && (
                <TunnelDetails info={endpoint.tunnelInfo} />
              )}
            </ToolListSurface>
          </ToolSection>

          {authChallenge && (
            <ToolSection title={t("Authentication")}>
              <Card size="sm">
                <CardContent className="flex flex-col gap-4">
                  {challengeError !== "" && (
                    <Alert variant="destructive">
                      <AlertTriangle className="size-4" />
                      <AlertDescription className="break-words text-destructive">
                        {challengeError}
                      </AlertDescription>
                    </Alert>
                  )}
                  {authChallenge.banner && (
                    <blockquote className="rounded-2xl border-s-2 border-border bg-muted/40 px-3.5 py-2.5 text-sm whitespace-pre-wrap text-muted-foreground">
                      {authChallenge.banner}
                    </blockquote>
                  )}
                  {authChallenge.message && (
                    <p className="text-sm text-foreground">{authChallenge.message}</p>
                  )}
                  {authChallenge.challenge.case === "browser" ? (
                    <BrowserChallengeFallback
                      key={`${endpoint.endpointTag}:${authChallenge.id}`}
                      endpointTag={endpoint.endpointTag}
                      challengeID={authChallenge.id}
                    />
                  ) : authChallenge.challenge.case === "form" ? (
                    <AuthForm
                      key={`${endpoint.endpointTag}:${authChallenge.id}`}
                      endpointTag={endpoint.endpointTag}
                      challenge={authChallenge}
                      form={authChallenge.challenge.value}
                    />
                  ) : (
                    <div
                      className="flex items-center gap-2 text-sm text-muted-foreground"
                      role="status"
                    >
                      <Loader2 className="size-4 animate-spin" />
                      <span>{t("Verifying")}</span>
                    </div>
                  )}
                </CardContent>
              </Card>
            </ToolSection>
          )}
        </div>
      )}
    </div>
  );
}

function BrowserChallengeFallback({
  endpointTag,
  challengeID,
}: {
  endpointTag: string;
  challengeID: string;
}) {
  const api = useApi();
  const { t } = useI18n();
  const [canceling, setCanceling] = useState(false);
  const disposed = useRef(false);

  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
    };
  }, []);

  const cancel = async () => {
    if (canceling) {
      return;
    }
    setCanceling(true);
    try {
      await api.client.cancelOpenConnectAuthChallenge({
        endpointTag,
        challengeID,
      });
    } catch (error: unknown) {
      if (!disposed.current) {
        showError(error);
      }
    } finally {
      if (!disposed.current) {
        setCanceling(false);
      }
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Alert>
        <Info className="size-4" />
        <AlertDescription>
          {t("Browser SSO requires the native desktop application")}
        </AlertDescription>
      </Alert>
      <div>
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => void cancel()}
          disabled={canceling}
        >
          {canceling && <Loader2 className="size-4 animate-spin" />}
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

function TunnelDetails({ info }: { info: OpenConnectTunnelInfo }) {
  const { t, language } = useI18n();
  const now = useNow(30_000);
  const ipv4 = info.ipv4.filter(Boolean).join(", ");
  const ipv6 = info.ipv6.filter(Boolean).join(", ");
  const dns = info.dns.filter(Boolean).join(", ");

  return (
    <>
      {info.server && <DataRow label={t("Server")} value={info.server} mono ltr />}
      {info.flavor && <DataRow label={t("Flavor")} value={info.flavor} mono ltr />}
      {info.transport && <DataRow label={t("Transport")} value={info.transport} mono ltr />}
      {ipv4 && <DataRow label={t("IPv4")} value={ipv4} mono ltr />}
      {ipv6 && <DataRow label={t("IPv6")} value={ipv6} mono ltr />}
      {dns && <DataRow label={t("DNS")} value={dns} mono ltr />}
      {info.mtu > 0 && <DataRow label={t("MTU")} value={String(info.mtu)} mono ltr />}
      {info.connectedSince > 0n && (
        <DataRow
          label={t("Connected")}
          value={formatRelativeTime(Number(info.connectedSince) * 1000, now, language)}
        />
      )}
    </>
  );
}

function AuthForm({
  endpointTag,
  challenge,
  form,
}: {
  endpointTag: string;
  challenge: OpenConnectAuthChallenge;
  form: OpenConnectAuthForm;
}) {
  const api = useApi();
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const idPrefix = useId();
  const [phase, setPhase] = useState<"idle" | "submitting" | "submitted">("idle");
  const [canceling, setCanceling] = useState(false);
  const disposed = useRef(false);

  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
    };
  }, []);

  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      form.fields.map((field) => [field.submissionKey, initialFieldValue(field)]),
    ),
  );
  const firstEmpty = form.fields.findIndex(
    (field) => (values[field.submissionKey] ?? "") === "",
  );

  if (phase === "submitted") {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" />
        <span>{t("Verifying")}</span>
      </div>
    );
  }

  const busy = phase === "submitting" || canceling;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    setPhase("submitting");
    api.client
      .submitOpenConnectAuthResponse({
        endpointTag,
        challengeID: challenge.id,
        response: {
          case: "form",
          value: { values },
        },
      })
      .then(() => {
        if (!disposed.current) {
          setPhase("submitted");
        }
      })
      .catch((error: unknown) => {
        if (!disposed.current) {
          setPhase("idle");
          showError(error);
        }
      });
  };

  const cancel = () => {
    if (busy) {
      return;
    }
    setCanceling(true);
    api.client
      .cancelOpenConnectAuthChallenge({
        endpointTag,
        challengeID: challenge.id,
      })
      .catch((error: unknown) => {
        if (!disposed.current) {
          showError(error);
        }
      })
      .finally(() => {
        if (!disposed.current) {
          setCanceling(false);
        }
      });
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      {form.fields.map((field, index) => {
        const id = `${idPrefix}-${index}`;
        const value = values[field.submissionKey] ?? "";
        const setValue = (next: string) =>
          setValues((current) => ({ ...current, [field.submissionKey]: next }));
        return (
          <div className="flex flex-col gap-2" key={field.submissionKey}>
            <Label htmlFor={id}>{field.label || field.name}</Label>
            {field.kind === "select" ? (
              <Select
                value={encodeSelectValue(value)}
                onValueChange={(next) => setValue(decodeSelectValue(next))}
                disabled={busy}
              >
                <SelectTrigger
                  id={id}
                  className="w-full min-w-0 *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:flex-1"
                  autoFocus={!isMobile && index === firstEmpty}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="w-(--anchor-width) max-w-(--anchor-width)">
                  {field.options.map((option) => (
                    <SelectItem
                      key={encodeSelectValue(option.value)}
                      value={encodeSelectValue(option.value)}
                      className="min-w-0"
                    >
                      <span className="block min-w-0 truncate">{option.label}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : field.kind === "password" ? (
              <SecretInput
                id={id}
                value={value}
                onChange={setValue}
                autoFocus={!isMobile && index === firstEmpty}
                disabled={busy}
              />
            ) : (
              <Input
                id={id}
                dir="ltr"
                type="text"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                autoComplete="off"
                autoFocus={!isMobile && index === firstEmpty}
                disabled={busy}
              />
            )}
          </div>
        );
      })}
      <div className="flex flex-col gap-2 pt-1">
        <Button type="submit" className="w-full" disabled={busy}>
          {phase === "submitting" && <Loader2 className="size-4 animate-spin" />}
          {form.fields.length === 0 ? t("Continue") : t("Submit")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={cancel}
          disabled={busy}
        >
          {canceling && <Loader2 className="size-4 animate-spin" />}
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function initialFieldValue(field: OpenConnectAuthFormField): string {
  if (field.kind !== "select") {
    return field.value;
  }
  return field.options.some((option) => option.value === field.value)
    ? field.value
    : (field.options[0]?.value ?? "");
}
