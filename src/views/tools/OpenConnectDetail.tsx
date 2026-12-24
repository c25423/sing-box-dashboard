import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Info, Loader2 } from "lucide-react";

import { formatRelativeTime } from "@/api/format";
import { useApi, useIsMobile, useNow } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useI18n } from "@/app/i18n";
import {
  DetailFieldSection,
  DetailSection,
  type DetailField,
} from "@/components/shared/DetailDialog";
import { SecretInput } from "@/components/shared/SecretInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isCoarsePointer } from "@/components/ui/modalFocus";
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
  OpenConnectEndpointStatus,
} from "@/gen/daemon/started_service_pb";
import {
  TunnelErrorAlert,
  TunnelStatusFallbackSection,
  buildTunnelAddressFields,
} from "./tunnelEndpointShared";

const EMPTY_SELECT_VALUE = "__empty__";

function encodeSelectValue(value: string): string {
  return value === "" ? EMPTY_SELECT_VALUE : `v:${value}`;
}

function decodeSelectValue(value: string): string {
  return value === EMPTY_SELECT_VALUE ? "" : value.slice(2);
}

export function OpenConnectDetailBody({
  active,
  endpoint,
}: {
  active: boolean;
  endpoint: OpenConnectEndpointStatus;
}) {
  const { t, language } = useI18n();
  const now = useNow(30_000);
  const info = endpoint.state === "connected" ? endpoint.tunnelInfo : undefined;
  const authChallenge = endpoint.state === "auth-pending" ? endpoint.authChallenge : undefined;

  const connectionFields: DetailField[] = info
    ? (
        [
          { id: "endpoint", label: t("Endpoint"), value: endpoint.endpointTag, dir: "auto" },
          { id: "server", label: t("Server"), value: info.server, copyable: true, dir: "ltr" },
          { id: "flavor", label: t("Flavor"), value: info.flavor, dir: "ltr" },
          { id: "transport", label: t("Transport"), value: info.transport, dir: "ltr" },
          { id: "mtu", label: t("MTU"), value: info.mtu > 0 ? String(info.mtu) : "", dir: "ltr" },
          {
            id: "connected",
            label: t("Connected"),
            value:
              info.connectedSince > 0n
                ? formatRelativeTime(Number(info.connectedSince) * 1000, now, language)
                : "",
            dir: "auto",
          },
        ] satisfies DetailField[]
      ).filter((field) => field.value !== "")
    : [];

  const addressFields = info ? buildTunnelAddressFields(info, t) : [];

  return (
    <div className="flex flex-col gap-5">
      {endpoint.error !== "" && <TunnelErrorAlert message={endpoint.error} />}

      <DetailFieldSection title={t("Connection")} fields={connectionFields} />
      <DetailFieldSection title={t("Addresses")} fields={addressFields} />

      {authChallenge && (
        <DetailSection
          title={t("Authentication")}
          surfaceClassName="divide-y-0 flex flex-col gap-4 p-4"
        >
          {authChallenge.error !== "" && <TunnelErrorAlert message={authChallenge.error} />}
          {authChallenge.banner && (
            <blockquote className="rounded-2xl border-s-2 border-border bg-muted/40 px-3.5 py-2.5 text-sm whitespace-pre-wrap wrap-anywhere text-muted-foreground">
              {authChallenge.banner}
            </blockquote>
          )}
          {authChallenge.message && (
            <p className="text-sm wrap-anywhere text-foreground">{authChallenge.message}</p>
          )}
          {authChallenge.challenge.case === "browser" ? (
            <BrowserChallengeFallback
              key={`${endpoint.endpointTag}:${authChallenge.id}`}
              active={active}
              endpointTag={endpoint.endpointTag}
              challengeID={authChallenge.id}
            />
          ) : authChallenge.challenge.case === "form" ? (
            <AuthForm
              key={`${endpoint.endpointTag}:${authChallenge.id}`}
              active={active}
              endpointTag={endpoint.endpointTag}
              challenge={authChallenge}
              form={authChallenge.challenge.value}
            />
          ) : (
            <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 className="size-4 animate-spin" />
              <span>{t("Verifying")}</span>
            </div>
          )}
        </DetailSection>
      )}

      {connectionFields.length === 0 && addressFields.length === 0 && !authChallenge && (
        <TunnelStatusFallbackSection
          endpointTag={endpoint.endpointTag}
          state={endpoint.state}
          stateText={endpoint.stateText}
        />
      )}
    </div>
  );
}

function BrowserChallengeFallback({
  active,
  endpointTag,
  challengeID,
}: {
  active: boolean;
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
    if (!active || canceling) {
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
          disabled={!active || canceling}
        >
          {canceling && <Loader2 className="size-4 animate-spin" />}
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

function AuthForm({
  active,
  endpointTag,
  challenge,
  form,
}: {
  active: boolean;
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
  const allowAutoFocus = !isMobile && !isCoarsePointer();

  if (phase === "submitted") {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" />
        <span>{t("Verifying")}</span>
      </div>
    );
  }

  const busy = !active || phase === "submitting" || canceling;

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
        const hasSelectedOption =
          field.kind === "select" && field.options.some((option) => option.value === value);
        const setValue = (next: string) =>
          setValues((current) => ({ ...current, [field.submissionKey]: next }));
        const autoFocus = allowAutoFocus && index === firstEmpty;
        return (
          <div className="flex flex-col gap-2" key={field.submissionKey}>
            <Label htmlFor={id}>{field.label || field.name}</Label>
            {field.kind === "select" ? (
              <Select
                width="full"
                value={hasSelectedOption ? encodeSelectValue(value) : null}
                onValueChange={(next) => setValue(decodeSelectValue(next))}
                disabled={busy}
              >
                <SelectTrigger id={id} autoFocus={autoFocus}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {field.options.map((option) => (
                    <SelectItem
                      key={encodeSelectValue(option.value)}
                      value={encodeSelectValue(option.value)}
                    >
                      <bdi className="block truncate">{option.label}</bdi>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : field.kind === "password" ? (
              <SecretInput
                id={id}
                value={value}
                onChange={setValue}
                autoFocus={autoFocus}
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
                autoFocus={autoFocus}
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
