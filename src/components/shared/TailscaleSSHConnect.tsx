import { useId, useState } from "react";

import { navigate, useIsMobile } from "@/app/context";
import { useI18n } from "@/app/i18n";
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
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { TailscalePeer } from "@/gen/daemon/started_service_pb";
import {
  buildSSHSession,
  loadSSHPrefs,
  peerDisplayName,
  saveSSHPrefs,
  SSH_DEFAULT_TERMINAL_TYPE,
  SSH_DEFAULT_USERNAME,
  sshSessionPath,
  type SSHSessionOptions,
} from "@/lib/tailscaleSSH";
import { TerminalOverlay } from "@/views/TerminalView";

export function useTailscaleSSH(tag: string) {
  const isMobile = useIsMobile();
  const [promptPeer, setPromptPeer] = useState<TailscalePeer | null>(null);
  const [mobileSession, setMobileSession] = useState<SSHSessionOptions | null>(null);

  const openSession = (peer: TailscalePeer, username: string, terminalType: string) => {
    const path = sshSessionPath(tag, peer.stableID, username, terminalType);
    if (isMobile) {
      setMobileSession(buildSSHSession(tag, peer, username, terminalType));
      return;
    }
    const url = new URL(location.href);
    url.hash = `#/${path}`;
    if (!window.open(url.toString(), "_blank", "width=960,height=640")) {
      navigate(path);
    }
  };

  const connect = (peer: TailscalePeer) => {
    const peerPrefs = loadSSHPrefs()[peer.stableID];
    if (peerPrefs?.remember) {
      openSession(peer, peerPrefs.username, peerPrefs.terminalType);
    } else {
      setPromptPeer(() => peer);
    }
  };

  const element = (
    <>
      {promptPeer && (
        <SSHPrompt
          key={promptPeer.stableID}
          peer={promptPeer}
          onCancel={() => setPromptPeer(null)}
          onConnect={(username, terminalType, remember) => {
            saveSSHPrefs(promptPeer.stableID, { username, terminalType, remember });
            setPromptPeer(null);
            openSession(promptPeer, username, terminalType);
          }}
        />
      )}
      {mobileSession && (
        <TerminalOverlay
          tag={tag}
          initialSession={mobileSession}
          onClose={() => setMobileSession(null)}
        />
      )}
    </>
  );

  return {
    connect,
    prompt: (peer: TailscalePeer) => setPromptPeer(() => peer),
    element,
  };
}

function SSHPrompt(props: {
  peer: TailscalePeer;
  onCancel: () => void;
  onConnect: (username: string, terminalType: string, remember: boolean) => void;
}) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const formId = useId();
  const usernameId = useId();
  const terminalTypeId = useId();
  const rememberId = useId();

  const [initial] = useState(() => loadSSHPrefs()[props.peer.stableID]);
  const [username, setUsername] = useState(initial?.username ?? SSH_DEFAULT_USERNAME);
  const [terminalType, setTerminalType] = useState(
    initial?.terminalType ?? SSH_DEFAULT_TERMINAL_TYPE,
  );
  const [remember, setRemember] = useState(initial?.remember ?? false);

  const valid = username.trim() !== "";

  const submit = () => {
    const trimmed = username.trim();
    if (trimmed === "") {
      return;
    }
    props.onConnect(trimmed, terminalType.trim() || SSH_DEFAULT_TERMINAL_TYPE, remember);
  };

  const peerName = peerDisplayName(props.peer);

  const body = (
    <form
      id={formId}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={usernameId}>{t("Username")}</Label>
        <Input
          id={usernameId}
          dir="ltr"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={terminalTypeId}>{t("Terminal type")}</Label>
        <Input
          id={terminalTypeId}
          dir="ltr"
          value={terminalType}
          onChange={(event) => setTerminalType(event.target.value)}
        />
      </div>

      <div className="flex items-center justify-between gap-3 py-1">
        <Label htmlFor={rememberId} className="font-normal">
          {t("Remember SSH options")}
        </Label>
        <Switch id={rememberId} checked={remember} onCheckedChange={setRemember} />
      </div>

      <div className="space-y-1.5 text-xs leading-4 text-muted-foreground">
        <p>
          {t(
            "If enabled, Connect will open the session directly without asking again. This also applies to the shortcut menu on this peer's entry in the peer list.",
          )}
        </p>
        <p>
          {t(
            "This peer will also appear in the New Session menu when connected to other peers via SSH.",
          )}
        </p>
      </div>
    </form>
  );

  const actions = (
    <>
      <Button type="submit" form={formId} disabled={!valid}>
        {t("Connect")}
      </Button>
      <Button type="button" variant="outline" onClick={props.onCancel}>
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
            props.onCancel();
          }
        }}
      >
        <DrawerContent>
          <DrawerHeader className="border-b border-border/60">
            <DrawerTitle>{t("SSH Configuration")}</DrawerTitle>
            <DrawerDescription dir="auto">{peerName}</DrawerDescription>
          </DrawerHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{body}</div>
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
          props.onCancel();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("SSH Configuration")}</DialogTitle>
          <DialogDescription dir="auto">{peerName}</DialogDescription>
        </DialogHeader>
        {body}
        <DialogFooter>{actions}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
