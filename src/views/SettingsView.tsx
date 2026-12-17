import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Code2,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Palette,
  Pencil,
  Plus,
  Search,
  Server as ServerIcon,
  SlidersHorizontal,
  SunMoon,
  Terminal,
  Trash2,
} from "lucide-react";

import {
  createServerId,
  normalizeServerUrl,
  removeServer,
  serverDisplayName,
  upsertServer,
  type Server,
  type ServersState,
} from "@/api/config";
import {
  ACCENT_PRESETS,
  isAccentPreset,
  navigate,
  normalizeAccentColor,
  type AccentPreference,
  type AccentPreset,
  type ThemePreference,
} from "@/app/context";
import {
  loadDisableDeprecatedWarnings,
  saveDisableDeprecatedWarnings,
} from "@/app/deprecatedWarnings";
import { useTerminalConfig } from "@/app/hooks";
import { LanguageSelect, useI18n, type MessageKey } from "@/app/i18n";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import {
  ReachabilityIndicator,
  useServerReachability,
} from "@/components/shared/ReachabilityIndicator";
import { SearchInput } from "@/components/shared/SearchInput";
import { SecretInput } from "@/components/shared/SecretInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { useViewport } from "@/hooks/useViewport";
import {
  DEFAULT_DARK_THEME_NAME,
  DEFAULT_LIGHT_THEME_NAME,
  loadTerminalConfig,
  saveTerminalConfig,
  type TerminalConfig,
} from "@/lib/tailscaleSSH";
import {
  DEFAULT_TERMINAL_FONT_NAME,
  parseCustomTheme,
  type Scheme,
  type TerminalThemeEntry,
} from "@/lib/terminalTheme";
import { cn } from "@/lib/utils";

export { LanguageSelect, SecretInput };

const ACCENT_META: Record<AccentPreset, { label: MessageKey; color?: string }> = {
  default: { label: "Monochrome" },
  blue: { label: "Blue", color: "#007aff" },
  purple: { label: "Purple", color: "#9333ea" },
  pink: { label: "Pink", color: "#e11d74" },
  red: { label: "Red", color: "#dc2626" },
  orange: { label: "Orange", color: "#ea580c" },
  yellow: { label: "Yellow", color: "#eab308" },
  green: { label: "Green", color: "#16a34a" },
  graphite: { label: "Graphite", color: "#6b7280" },
};

export function AppearanceSelect({
  value,
  onChange,
  className,
}: {
  value: ThemePreference;
  onChange: (value: ThemePreference) => void;
  className?: string;
}) {
  const { t } = useI18n();

  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next as ThemePreference)}
      items={{
        auto: t("System"),
        light: t("Light"),
        dark: t("Dark"),
      }}
    >
      <SelectTrigger className={className} aria-label={t("Appearance")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value="auto">{t("System")}</SelectItem>
        <SelectItem value="light">{t("Light")}</SelectItem>
        <SelectItem value="dark">{t("Dark")}</SelectItem>
      </SelectContent>
    </Select>
  );
}

export function AccentPicker({
  value,
  onChange,
  className,
}: {
  value: AccentPreference;
  onChange: (value: AccentPreference) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const { isMobile } = useViewport();
  const [open, setOpen] = useState(false);
  const customValue = !isAccentPreset(value) ? value : "";
  const [hexDraft, setHexDraft] = useState(customValue);

  const activeLabel = isAccentPreset(value) ? t(ACCENT_META[value].label) : value;
  const pickerColor = customValue || "#007aff";
  const hexInvalid = hexDraft.trim() !== "" && normalizeAccentColor(hexDraft) === null;

  const triggerButton = (
    <Button
      type="button"
      variant="ghost"
      aria-label={t("Theme")}
      className={cn(
        "h-9 gap-2 rounded-full border border-transparent bg-input/50 px-3 font-normal hover:bg-input/70 dark:bg-input/80 dark:hover:bg-input",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="size-3.5 shrink-0 rounded-full ring-1 ring-foreground/15"
        style={{ backgroundColor: "var(--accent-swatch)" }}
      />
      <span className="truncate">{activeLabel}</span>
    </Button>
  );

  const pickerBody = (
    <>
      <div className="grid grid-cols-3 gap-1.5">
        {ACCENT_PRESETS.map((preset) => {
          const meta = ACCENT_META[preset];
          const selected = value === preset;
          return (
            <button
              key={preset}
              type="button"
              onClick={() => {
                onChange(preset);
                setOpen(false);
              }}
              className={cn(
                "flex items-center gap-1.5 rounded-2xl px-2.5 py-2 text-start text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "bg-accent font-semibold text-accent-foreground"
                  : "font-normal text-muted-foreground hover:bg-muted/70 hover:text-foreground",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-3.5 shrink-0 items-center justify-center rounded-full ring-1 ring-foreground/15",
                  preset === "default" && "bg-foreground text-background",
                )}
                style={meta.color ? { backgroundColor: meta.color } : undefined}
              >
                {selected ? (
                  <Check
                    className={cn(
                      "size-2.5 stroke-[3]",
                      preset === "default"
                        ? "text-background"
                        : preset === "yellow"
                          ? "text-neutral-950"
                          : "text-white",
                    )}
                  />
                ) : null}
              </span>
              <span className="min-w-0 flex-1 truncate">{t(meta.label)}</span>
            </button>
          );
        })}
      </div>

      <Separator />

      <div className="space-y-2">
        <div className="text-xs font-semibold text-muted-foreground">{t("Custom color")}</div>
        <div className="flex items-center gap-2">
          <label className="relative flex size-9 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-border transition-[box-shadow,border-color] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/30">
            <span className="size-full" style={{ backgroundColor: pickerColor }} />
            <input
              type="color"
              aria-label={t("Custom color")}
              value={pickerColor}
              onChange={(event) => {
                const next = event.target.value.toLowerCase();
                setHexDraft(next);
                onChange(next);
              }}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
          <Input
            dir="ltr"
            value={hexDraft}
            placeholder="#007aff"
            aria-label={t("Custom color")}
            aria-invalid={hexInvalid || undefined}
            onChange={(event) => {
              const raw = event.target.value;
              setHexDraft(raw);
              const normalized = normalizeAccentColor(raw);
              if (normalized !== null) {
                onChange(normalized);
              }
            }}
            className="tabular-mono"
          />
        </div>
      </div>
    </>
  );

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      setHexDraft(!isAccentPreset(value) ? value : "");
    }
  };

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={handleOpenChange}>
        <DrawerTrigger render={triggerButton} />
        <DrawerContent>
          <DrawerHeader className="border-b border-border/60">
            <DrawerTitle>{t("Theme")}</DrawerTitle>
            <DrawerDescription className="sr-only">{t("Theme")}</DrawerDescription>
          </DrawerHeader>
          <div className="flex flex-col gap-3 overflow-y-auto px-5 py-4">{pickerBody}</div>
          <DrawerFooter>
            <DrawerClose render={<Button type="button" variant="outline" />}>
              {t("Close")}
            </DrawerClose>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger render={triggerButton} />
      <PopoverContent
        align="end"
        collisionPadding={16}
        className="max-h-(--available-height) w-72 gap-3 overflow-y-auto rounded-3xl p-3.5"
      >
        {pickerBody}
      </PopoverContent>
    </Popover>
  );
}

function SettingsNavRow({
  icon,
  title,
  onClick,
  href,
}: {
  icon: ReactNode;
  title: string;
  onClick?: () => void;
  href?: string;
}) {
  const content = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-normal text-foreground">
        {title}
      </span>
      {href ? (
        <ExternalLink className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      ) : (
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
          aria-hidden="true"
        />
      )}
    </>
  );

  const rowClassName =
    "flex w-full items-center gap-3 px-4 py-3 text-start transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50";

  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={rowClassName}>
        {content}
      </a>
    );
  }

  return (
    <button type="button" onClick={onClick} className={rowClassName}>
      {content}
    </button>
  );
}

export function SettingsView() {
  const { t } = useI18n();

  return (
    <div className="space-y-6">
      <PageHeader title={t("Settings")} />

      <div className="space-y-6">
        <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
          <SettingsNavRow
            icon={<SlidersHorizontal className="size-4" />}
            title={t("Preferences")}
            onClick={() => navigate("settings/preferences")}
          />
          <SettingsNavRow
            icon={<ServerIcon className="size-4" />}
            title={t("Servers")}
            onClick={() => navigate("settings/servers")}
          />
        </div>

        <div className="space-y-2">
          <h2 className="px-1 text-xs leading-4 font-semibold tracking-[0.06em] text-muted-foreground uppercase">
            {t("About")}
          </h2>
          <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
            <SettingsNavRow
              icon={<FileText className="size-4" />}
              title={t("Documentation")}
              href="https://sing-box.sagernet.org"
            />
            <SettingsNavRow
              icon={<Code2 className="size-4" />}
              title={t("Source Code")}
              href="https://github.com/SagerNet/sing-box-dashboard"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export function PreferencesView(props: {
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  accent: AccentPreference;
  onAccentChange: (accent: AccentPreference) => void;
  coreVersion?: string | null;
}) {
  const { t } = useI18n();
  const [disableWarnings, setDisableWarnings] = useState(loadDisableDeprecatedWarnings);
  const deprecatedSwitchId = useId();
  const isPrereleaseCore = (props.coreVersion ?? "").includes("-");

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("Preferences")}
        back={{ label: t("Settings"), onClick: () => navigate("settings") }}
      />

      <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <SunMoon className="size-4" />
            </span>
            <span className="truncate text-sm font-normal text-foreground">
              {t("Appearance")}
            </span>
          </div>
          <AppearanceSelect value={props.theme} onChange={props.onThemeChange} />
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <Palette className="size-4" />
            </span>
            <span className="truncate text-sm font-normal text-foreground">
              {t("Theme")}
            </span>
          </div>
          <AccentPicker value={props.accent} onChange={props.onAccentChange} />
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <Globe className="size-4" />
            </span>
            <span className="truncate text-sm font-normal text-foreground">
              {t("Language")}
            </span>
          </div>
          <LanguageSelect />
        </div>
      </div>

      <div className="space-y-2">
        <h2 className="px-1 text-xs leading-4 font-semibold tracking-[0.06em] text-muted-foreground uppercase">
          Tailscale
        </h2>
        <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
          <SettingsNavRow
            icon={<Terminal className="size-4" />}
            title={t("Terminal Configuration")}
            onClick={() => navigate("settings/preferences/terminal")}
          />
        </div>
      </div>

      {isPrereleaseCore ? (
        <div className="space-y-2">
          <h2 className="px-1 text-xs leading-4 font-semibold tracking-[0.06em] text-muted-foreground uppercase">
            {t("Beta Settings")}
          </h2>
          <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <label
                  htmlFor={deprecatedSwitchId}
                  className="block cursor-pointer text-sm leading-5 font-normal text-foreground"
                >
                  {t("Disable Deprecated Warnings")}
                </label>
                <p className="text-xs leading-4 text-muted-foreground">
                  {t("Do not show warnings about usages of deprecated features.")}
                </p>
              </div>
              <Switch
                id={deprecatedSwitchId}
                checked={disableWarnings}
                aria-label={t("Disable Deprecated Warnings")}
                onCheckedChange={(checked) => {
                  setDisableWarnings(checked);
                  saveDisableDeprecatedWarnings(checked);
                }}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const FONT_SIZES = [8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32];

const FONT_FAMILIES = [
  DEFAULT_TERMINAL_FONT_NAME,
  "Menlo",
  "Monaco",
  "SF Mono",
  "Consolas",
  "Cascadia Code",
  "Fira Code",
  "JetBrains Mono",
  "Source Code Pro",
  "IBM Plex Mono",
  "Roboto Mono",
  "Ubuntu Mono",
  "Courier New",
];

const CUSTOM_THEME_PLACEHOLDER = `{
  "background": "#1e1e1e",
  "foreground": "#d4d4d4",
  "cursor": "#d4d4d4",
  "selectionBackground": "#264f78"
}`;

function ThemeSchemeSection(props: {
  scheme: Scheme;
  name: string;
  custom: string;
  onChange: (patch: Partial<TerminalConfig>) => void;
}) {
  const { t } = useI18n();
  const { scheme, name, custom } = props;
  const isDark = scheme === "dark";
  const isCustom = name === "";
  const remembered = useRef(
    name || (isDark ? DEFAULT_DARK_THEME_NAME : DEFAULT_LIGHT_THEME_NAME),
  );
  const customSwitchId = useId();
  const invalid = isCustom && custom.trim() !== "" && parseCustomTheme(custom) === null;

  const setName = (value: string) => {
    if (value !== "") {
      remembered.current = value;
    }
    props.onChange(isDark ? { darkThemeName: value } : { lightThemeName: value });
  };

  return (
    <div className="space-y-2">
      <h2 className="px-1 text-xs leading-4 font-semibold tracking-[0.06em] text-muted-foreground uppercase">
        {isDark ? t("Dark") : t("Light")}
      </h2>
      <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
        <button
          type="button"
          disabled={isCustom}
          onClick={() => navigate(`settings/preferences/terminal/theme/${scheme}`)}
          className="flex w-full items-center gap-3 px-4 py-3 text-start transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50 disabled:pointer-events-none disabled:opacity-50"
        >
          <span className="min-w-0 flex-1 truncate text-sm leading-5 font-normal text-foreground">
            {t("Theme")}
          </span>
          <span className="max-w-44 truncate text-xs text-muted-foreground">
            {isCustom ? t("Custom theme") : name}
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />
        </button>

        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <label
            htmlFor={customSwitchId}
            className="min-w-0 flex-1 cursor-pointer truncate text-sm leading-5 font-normal text-foreground"
          >
            {t("Custom theme")}
          </label>
          <Switch
            id={customSwitchId}
            checked={isCustom}
            aria-label={t("Custom theme")}
            onCheckedChange={(checked) => setName(checked ? "" : remembered.current)}
          />
        </div>

        {isCustom ? (
          <button
            type="button"
            onClick={() => navigate(`settings/preferences/terminal/custom/${scheme}`)}
            className="flex w-full items-center gap-3 px-4 py-3 text-start transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50"
          >
            <span className="min-w-0 flex-1 truncate text-sm leading-5 font-normal text-foreground">
              {t("Edit custom theme")}
            </span>
            {invalid ? (
              <span className="text-xs font-semibold text-destructive">
                {t("Invalid theme JSON")}
              </span>
            ) : null}
            <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function TerminalConfigurationView() {
  const { t } = useI18n();
  const config = useTerminalConfig();
  const symbolBarSwitchId = useId();

  const update = (patch: Partial<TerminalConfig>) => {
    saveTerminalConfig({ ...config, ...patch });
  };

  const activeFontFamily = config.fontFamily.trim() || DEFAULT_TERMINAL_FONT_NAME;

  const fontFamilyOptions = useMemo(
    () =>
      FONT_FAMILIES.includes(activeFontFamily)
        ? FONT_FAMILIES
        : [activeFontFamily, ...FONT_FAMILIES],
    [activeFontFamily],
  );

  const fontFamilyItems = useMemo(
    () => Object.fromEntries(fontFamilyOptions.map((family) => [family, family])),
    [fontFamilyOptions],
  );

  const fontSizeItems = useMemo(
    () => Object.fromEntries(FONT_SIZES.map((size) => [String(size), String(size)])),
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("Terminal Configuration")}
        back={{ label: t("Preferences"), onClick: () => navigate("settings/preferences") }}
      />

      <ThemeSchemeSection
        scheme="light"
        name={config.lightThemeName}
        custom={config.lightThemeCustom}
        onChange={update}
      />

      <ThemeSchemeSection
        scheme="dark"
        name={config.darkThemeName}
        custom={config.darkThemeCustom}
        onChange={update}
      />

      <div className="space-y-2">
        <h2 className="px-1 text-xs leading-4 font-semibold tracking-[0.06em] text-muted-foreground uppercase">
          {t("Font")}
        </h2>
        <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <span className="truncate text-sm leading-5 font-normal text-foreground">
              {t("Font family")}
            </span>
            <Select
              value={activeFontFamily}
              onValueChange={(val) =>
                update({ fontFamily: val === DEFAULT_TERMINAL_FONT_NAME ? "" : val })
              }
              items={fontFamilyItems}
            >
              <SelectTrigger aria-label={t("Font family")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {fontFamilyOptions.map((family) => (
                  <SelectItem key={family} value={family}>
                    {family}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <span className="truncate text-sm leading-5 font-normal text-foreground">
              {t("Font size")}
            </span>
            <Select
              value={String(config.fontSize)}
              onValueChange={(value) => update({ fontSize: Number(value) })}
              items={fontSizeItems}
            >
              <SelectTrigger aria-label={t("Font size")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {FONT_SIZES.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {String(size)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <h2 className="px-1 text-xs leading-4 font-semibold tracking-[0.06em] text-muted-foreground uppercase">
          {t("Symbol Bar")}
        </h2>
        <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <label
              htmlFor={symbolBarSwitchId}
              className="min-w-0 flex-1 cursor-pointer truncate text-sm leading-5 font-normal text-foreground"
            >
              {t("Always show")}
            </label>
            <Switch
              id={symbolBarSwitchId}
              checked={config.symbolBarAlwaysShow}
              aria-label={t("Always show")}
              onCheckedChange={(checked) => update({ symbolBarAlwaysShow: checked })}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export function TerminalThemeEditorView(props: { scheme: Scheme }) {
  const { t } = useI18n();
  const isDark = props.scheme === "dark";
  const [value, setValue] = useState(() => {
    const config = loadTerminalConfig();
    return isDark ? config.darkThemeCustom : config.lightThemeCustom;
  });
  const invalid = value.trim() !== "" && parseCustomTheme(value) === null;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("Custom theme")}
        back={{
          label: t("Terminal Configuration"),
          onClick: () => navigate("settings/preferences/terminal"),
        }}
      />

      <div className="space-y-2">
        <textarea
          dir="ltr"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={t("Custom theme")}
          aria-invalid={invalid}
          placeholder={CUSTOM_THEME_PLACEHOLDER}
          value={value}
          onChange={(event) => {
            const next = event.target.value;
            setValue(() => next);
            const latest = loadTerminalConfig();
            saveTerminalConfig(
              isDark ? { ...latest, darkThemeCustom: next } : { ...latest, lightThemeCustom: next },
            );
          }}
          className={cn(
            "min-h-64 w-full rounded-3xl border border-transparent bg-input/50 p-4 font-mono text-sm leading-5 text-foreground transition-[color,box-shadow,border-color] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 coarse:text-base dark:bg-input/80",
          )}
        />
        {invalid ? (
          <p className="px-1 text-xs leading-4 text-destructive">{t("Invalid theme JSON")}</p>
        ) : null}
        <p className="px-1 text-xs leading-4 text-muted-foreground">
          {t("Colors use the xterm.js theme format.")}{" "}
          <a
            href="https://xtermjs.org/docs/api/terminal/interfaces/itheme/"
            target="_blank"
            rel="noreferrer"
            className="text-primary underline underline-offset-3"
          >
            {t("Learn more")}
          </a>
        </p>
      </div>
    </div>
  );
}

function ThemePreview({ theme }: { theme: TerminalThemeEntry["theme"] }) {
  const fg = theme.foreground;
  const color = (value?: string) => value ?? fg;
  return (
    <span
      dir="ltr"
      className="flex shrink-0 flex-col justify-center rounded-xl border border-border/70 px-2.5 py-1.5 font-mono text-[10px] leading-[1.35] select-none"
      style={{ background: theme.background, color: fg }}
    >
      <span className="whitespace-nowrap">
        <span style={{ color: color(theme.green) }}>➜</span>{" "}
        <span style={{ color: color(theme.cyan) }}>~/project</span>{" "}
        <span style={{ color: color(theme.blue) }}>git:(</span>
        <span style={{ color: color(theme.red) }}>main</span>
        <span style={{ color: color(theme.blue) }}>)</span>
      </span>
      <span className="whitespace-nowrap">
        <span style={{ color: color(theme.yellow) }}>$</span>{" "}
        <span>npm</span> <span style={{ color: color(theme.magenta) }}>run</span>{" "}
        <span style={{ color: color(theme.green) }}>build</span>
      </span>
    </span>
  );
}

export function TerminalThemePickerView(props: { scheme: Scheme }) {
  const { t } = useI18n();
  const config = useTerminalConfig();
  const current = props.scheme === "dark" ? config.darkThemeName : config.lightThemeName;
  const [query, setQuery] = useState("");
  const [themes, setThemes] = useState<TerminalThemeEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setThemes(null);
    setLoadError(null);
    void import("@/lib/terminalThemes")
      .then((module) => {
        if (active) {
          setThemes(
            module.TERMINAL_THEMES.filter((entry) => entry.isDark === (props.scheme === "dark")),
          );
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setThemes([]);
          setLoadError(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      active = false;
    };
  }, [props.scheme]);

  const filtered = useMemo(() => {
    if (!themes) {
      return [];
    }
    const needle = query.trim().toLowerCase();
    return needle === ""
      ? themes
      : themes.filter((entry) => entry.name.toLowerCase().includes(needle));
  }, [themes, query]);

  const select = (name: string) => {
    const latest = loadTerminalConfig();
    saveTerminalConfig(
      props.scheme === "dark"
        ? { ...latest, darkThemeName: name }
        : { ...latest, lightThemeName: name },
    );
    navigate("settings/preferences/terminal");
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={props.scheme === "dark" ? t("Dark") : t("Light")}
        back={{
          label: t("Terminal Configuration"),
          onClick: () => navigate("settings/preferences/terminal"),
        }}
      />

      <SearchInput value={query} onChange={setQuery} placeholder={t("Search themes")} />

      {loadError !== null ? (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription className="break-words text-destructive">{loadError}</AlertDescription>
        </Alert>
      ) : themes === null ? (
        <div className="rounded-3xl border border-border bg-card">
          <EmptyState icon={<Loader2 className="size-5 animate-spin" />}>
            {t("Loading...")}
          </EmptyState>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-3xl border border-border bg-card">
          <EmptyState icon={Search} title={t("No data")} />
        </div>
      ) : (
        <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
          {filtered.map((entry) => {
            const selected = entry.name === current;
            return (
              <button
                key={entry.name}
                type="button"
                onClick={() => select(entry.name)}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-start transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50"
              >
                <ThemePreview theme={entry.theme} />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-sm text-foreground",
                    selected ? "font-semibold" : "font-normal",
                  )}
                >
                  {entry.name}
                </span>
                {selected ? <Check className="size-4 shrink-0 text-primary" /> : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ServersView(props: {
  serversState: ServersState;
  onServersChange: (state: ServersState) => void;
}) {
  const { t } = useI18n();
  const { servers, activeId } = props.serversState;
  const [editing, setEditing] = useState<Server | "new" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Server | null>(null);

  const saveServer = (server: Server) => {
    props.onServersChange(upsertServer(props.serversState, server));
    setEditing(null);
  };

  const deleteServer = (id: string) => {
    props.onServersChange(removeServer(props.serversState, id));
    setEditing(null);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("Servers")}
        back={{ label: t("Settings"), onClick: () => navigate("settings") }}
        actions={
          <Button type="button" onClick={() => setEditing("new")}>
            <Plus className="size-4" />
            <span>{t("Add")}</span>
          </Button>
        }
      />

      {servers.length === 0 ? (
        <div className="rounded-3xl border border-border bg-card">
          <EmptyState icon={ServerIcon} title={t("No servers")} />
        </div>
      ) : (
        <div className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card">
          {servers.map((server) => {
            const isActive = server.id === activeId;
            const displayName = serverDisplayName(server);
            return (
              <div
                key={server.id}
                className="flex items-center gap-2 pe-2 transition-colors hover:bg-muted/40"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!isActive) {
                      props.onServersChange({ ...props.serversState, activeId: server.id });
                    }
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start outline-none focus-visible:bg-muted/50"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      isActive ? "bg-status-good" : "bg-muted-foreground/30",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-foreground" dir="auto">
                        {displayName}
                      </span>
                      {isActive ? (
                        <Badge variant="secondary">{t("Active")}</Badge>
                      ) : null}
                    </div>
                    <div
                      className="tabular-mono truncate text-xs text-muted-foreground"
                      dir="ltr"
                    >
                      {server.url}
                    </div>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("Edit Server")}
                    title={t("Edit Server")}
                    onClick={() => setEditing(server)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("Delete")}
                    title={t("Delete")}
                    onClick={() => setConfirmDelete(server)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing !== null ? (
        <ServerDialog
          key={editing === "new" ? "new" : editing.id}
          server={editing === "new" ? null : editing}
          canDelete={editing !== "new" && servers.length > 0}
          onSave={saveServer}
          onDelete={(id) => {
            const target =
              servers.find((server) => server.id === id) ?? (editing === "new" ? null : editing);
            setEditing(null);
            if (target) {
              setConfirmDelete(target);
            }
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}

      <AlertDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmDelete(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete")}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete ? (
                <span className="inline-flex flex-wrap items-baseline gap-1.5">
                  <span className="font-semibold text-foreground" dir="auto">
                    {serverDisplayName(confirmDelete)}
                  </span>
                  <span className="tabular-mono text-xs" dir="ltr">
                    ({confirmDelete.url})
                  </span>
                </span>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirmDelete) {
                  deleteServer(confirmDelete.id);
                  setConfirmDelete(null);
                }
              }}
            >
              {t("Delete")}
            </AlertDialogAction>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function ServerDialog(props: {
  server: Server | null;
  canDelete: boolean;
  onSave: (server: Server) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { isMobile } = useViewport();
  const formId = useId();
  const nameId = useId();
  const urlId = useId();
  const secretId = useId();

  const [name, setName] = useState(props.server?.name ?? "");
  const [url, setUrl] = useState(props.server?.url ?? "");
  const [secret, setSecret] = useState(props.server?.secret ?? "");
  const reachability = useServerReachability(url, secret);

  const normalizedUrl = normalizeServerUrl(url);
  const valid = normalizedUrl !== "";
  const urlInvalid = url.trim() !== "" && !valid;
  const title = props.server ? t("Edit Server") : t("New Server");

  const formContent = (
    <form
      id={formId}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid) {
          return;
        }
        props.onSave({
          id: props.server?.id ?? createServerId(),
          name: name.trim(),
          url: normalizedUrl,
          secret,
        });
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={nameId}>{t("Name")}</Label>
        <Input
          id={nameId}
          value={name}
          placeholder={t("Optional")}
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
          aria-invalid={urlInvalid || undefined}
          onChange={(event) => setUrl(event.target.value)}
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
          onChange={setSecret}
        />
      </div>

      <ReachabilityIndicator reachability={reachability} url={url} />
    </form>
  );

  const actions = (
    <>
      <Button type="submit" form={formId} disabled={!valid}>
        {t("Save")}
      </Button>
      {props.server && props.canDelete ? (
        <Button
          type="button"
          variant="destructive"
          onClick={() => props.onDelete(props.server!.id)}
        >
          {t("Delete")}
        </Button>
      ) : null}
      <Button type="button" variant="outline" onClick={props.onClose}>
        {t("Cancel")}
      </Button>
    </>
  );

  if (isMobile) {
    return (
      <Drawer
        open
        onOpenChange={(open) => {
          if (!open) {
            props.onClose();
          }
        }}
      >
        <DrawerContent>
          <DrawerHeader className="border-b border-border/60">
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription className="sr-only">{title}</DrawerDescription>
          </DrawerHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{formContent}</div>
          <DrawerFooter>{actions}</DrawerFooter>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          props.onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{title}</DialogDescription>
        </DialogHeader>
        {formContent}
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
