"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentProfileInfo, ExtensionDescriptor, ToolCatalogEntry } from "@workbench/shared";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "../lib/api.ts";
import { SkillPicker, type SkillOption } from "./skill-picker.tsx";
import { ToolPicker } from "./tool-picker.tsx";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Card } from "./ui/card.tsx";
import { useConfirm } from "./ui/confirm-dialog.tsx";
import { Input } from "./ui/input.tsx";
import { Label } from "./ui/label.tsx";
import { Select } from "./ui/select.tsx";
import { Skeleton } from "./ui/skeleton.tsx";
import { Textarea } from "./ui/textarea.tsx";

interface Props {
  settings: Record<string, unknown> | null;
  onChanged?: () => void;
}

export function SettingsPanel({ settings, onChanged }: Props) {
  const [profiles, setProfiles] = useState<AgentProfileInfo[]>([]);
  const [selected, setSelected] = useState<string>("default");
  const selectedRef = useRef<string>("default");
  const [name, setName] = useState("");
  const [provider, setProvider] = useState("");
  const [modelId, setModelId] = useState("");
  const [tools, setTools] = useState<string[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [systemPrompt, setSystemPrompt] = useState("");
  const [extensions, setExtensions] = useState<ExtensionDescriptor[]>([]);
  const [skillsCatalog, setSkillsCatalog] = useState<SkillOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [providers, setProviders] = useState<string[]>([]);
  const [credentialProvider, setCredentialProvider] = useState("deepseek");
  const [credentialKey, setCredentialKey] = useState("");
  const [credentialBusy, setCredentialBusy] = useState(false);
  const { confirm, dialog } = useConfirm();

  // Same catalog the capability editor renders, served by the backend.
  const toolCatalog = useMemo(() => (settings?.tools ?? []) as ToolCatalogEntry[], [settings]);

  useEffect(() => {
    if (!settings) return;
    const nextProfiles = (settings.profiles ?? []) as AgentProfileInfo[];
    setProfiles(nextProfiles);
    setSkillsCatalog((settings.skills ?? []) as SkillOption[]);
    apiClient.extensions().then(setExtensions).catch(() => setExtensions([]));
    if (nextProfiles.length) {
      // Keep the current selection across a save-triggered settings reload.
      const keep = nextProfiles.find((profile) => profile.id === selectedRef.current) ?? nextProfiles[0];
      loadProfile(keep);
    }
  }, [settings]);

  useEffect(() => {
    apiClient
      .credentials()
      .then((result) => setProviders(result.providers))
      .catch(() => {});
  }, []);

  const loadProfile = (profile: AgentProfileInfo) => {
    selectedRef.current = profile.id;
    setSelected(profile.id);
    setName(profile.name);
    setProvider(profile.modelProvider ?? "");
    setModelId(profile.modelId ?? "");
    setTools(profile.tools);
    setSkills(profile.skills);
    setSystemPrompt(profile.systemPrompt ?? "");
  };

  const save = async () => {
    if (!name.trim()) {
      toast.error("Profile 名称不能为空");
      return;
    }
    setSaving(true);
    try {
      await apiClient.updateProfile(selected, {
        name: name.trim(),
        modelProvider: provider.trim() || null,
        modelId: modelId.trim() || null,
        tools,
        skills,
        systemPrompt: systemPrompt.trim() || null,
      });
      toast.success("Profile 已保存，新建会话将使用新配置");
      onChanged?.();
    } catch (error) {
      toast.error(String(error));
    } finally {
      setSaving(false);
    }
  };

  const toggleExtension = async (ext: ExtensionDescriptor) => {
    const enabling = !ext.enabled;
    const ok = await confirm({
      title: `${enabling ? "启用" : "停用"} ${ext.name}？`,
      description: "启停只影响之后新建的会话；已存在的会话需要重建才会生效。",
      confirmLabel: enabling ? "启用" : "停用",
      destructive: !enabling,
    });
    if (!ok) return;
    try {
      await apiClient.toggleExtension(ext.name, enabling);
      setExtensions(await apiClient.extensions());
      toast.success(`已${enabling ? "启用" : "停用"} ${ext.name}`);
    } catch (error) {
      toast.error(String(error));
    }
  };

  const refreshCredentials = async () => {
    setCredentialBusy(true);
    try {
      const result = await apiClient.refreshCredentials();
      const next = await apiClient.credentials();
      setProviders(next.providers);
      toast.success(
        result.reloaded.length > 0
          ? `已从 .env 重新加载：${result.reloaded.join(", ")}`
          : "已重新加载 .env（无变化）",
      );
    } catch (error) {
      toast.error(String(error));
    } finally {
      setCredentialBusy(false);
    }
  };

  const saveCredential = async () => {
    const provider = credentialProvider.trim();
    const key = credentialKey.trim();
    if (!provider || !key) {
      toast.error("provider 和 key 都不能为空");
      return;
    }
    setCredentialBusy(true);
    try {
      await apiClient.setCredential(provider, key);
      setCredentialKey("");
      const next = await apiClient.credentials();
      setProviders(next.providers);
      toast.success(`已临时设置 ${provider} 的 key（仅内存）`);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setCredentialBusy(false);
    }
  };

  if (!settings) {
    return (
      <div className="grid gap-3">
        <Skeleton className="h-20 w-full rounded-lg" />
        <Skeleton className="h-64 w-full rounded-lg" />
        <Skeleton className="h-32 w-full rounded-lg" />
      </div>
    );
  }

  const workspace = settings.workspace as { name?: string; id?: string } | undefined;

  return (
    <div className="grid gap-3">
      <Card className="p-4">
        <h2 className="text-sm font-medium">Workspace</h2>
        <p className="mt-1 text-xs text-muted-foreground">{workspace?.name ?? workspace?.id ?? "—"}</p>
      </Card>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-medium">模型凭证</h2>
          {providers.length === 0 && (
            <span className="text-[11px] text-muted-foreground">未检测到已配置 provider</span>
          )}
          {providers.map((provider) => (
            <Badge key={provider} variant="success">
              {provider}
            </Badge>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={credentialBusy}
            onClick={() => void refreshCredentials()}
          >
            <RefreshCw className={credentialBusy ? "animate-spin" : undefined} />
            从 .env 刷新
          </Button>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-[160px_minmax(0,1fr)_auto] sm:items-end">
          <div className="grid gap-1.5">
            <Label htmlFor="credential-provider">Provider</Label>
            <Input
              id="credential-provider"
              list="credential-providers"
              value={credentialProvider}
              onChange={(event) => setCredentialProvider(event.target.value)}
              placeholder="deepseek"
            />
            <datalist id="credential-providers">
              {["deepseek", "anthropic", "openai", "google"].map((provider) => (
                <option key={provider} value={provider} />
              ))}
            </datalist>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="credential-key">临时 API Key</Label>
            <Input
              id="credential-key"
              type="password"
              value={credentialKey}
              onChange={(event) => setCredentialKey(event.target.value)}
              placeholder="sk-..."
              autoComplete="off"
            />
          </div>
          <Button
            disabled={credentialBusy || !credentialKey.trim() || !credentialProvider.trim()}
            onClick={() => void saveCredential()}
          >
            临时设置
          </Button>
        </div>

        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
          临时 Key 只写入进程内存、不落盘，重启后失效。修改 .env 后必须点「从 .env 刷新」才会生效（会以 .env 为准并清掉临时 Key）；只新建会话不会让新 Key 生效。
        </p>
      </Card>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-medium">Agent Profile</h2>
          <Select
            className="ml-auto h-8 w-48 text-xs"
            value={selected}
            onChange={(event) => {
              const profile = profiles.find((item) => item.id === event.target.value);
              if (profile) loadProfile(profile);
            }}
          >
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
              </option>
            ))}
          </Select>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div className="grid gap-1.5">
            <Label htmlFor="profile-name">名称</Label>
            <Input id="profile-name" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="profile-provider">Model provider</Label>
            <Input
              id="profile-provider"
              value={provider}
              placeholder="deepseek"
              onChange={(event) => setProvider(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="profile-model">Model id</Label>
            <Input
              id="profile-model"
              value={modelId}
              placeholder="deepseek-flash"
              onChange={(event) => setModelId(event.target.value)}
            />
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-2 text-xs font-medium text-muted-foreground">
            Tools（与能力编辑共用同一目录；自定义工具始终启用）
          </div>
          <ToolPicker tools={toolCatalog} value={tools} onChange={setTools} />
        </div>

        <div className="mt-4">
          <div className="mb-2 text-xs font-medium text-muted-foreground">
            Skills（勾选后新 Session 加载其 SKILL.md）
          </div>
          <SkillPicker skills={skillsCatalog} value={skills} onChange={setSkills} />
        </div>

        <div className="mt-4 grid gap-1.5">
          <Label htmlFor="profile-system-prompt">系统提示词（追加到 Pi 基础提示词之后）</Label>
          <Textarea
            id="profile-system-prompt"
            className="min-h-24 text-xs"
            value={systemPrompt}
            onChange={(event) => setSystemPrompt(event.target.value)}
            placeholder="留空则不追加"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button disabled={saving} onClick={() => void save()}>
            {saving ? "保存中…" : "保存 Profile"}
          </Button>
        </div>
      </Card>

      <Card className="p-4">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-medium">Extensions</h2>
          <Badge variant="secondary">{extensions.length}</Badge>
        </div>
        <div className="mt-2 grid gap-1.5">
          {extensions.length === 0 && <p className="text-xs text-muted-foreground">未发现 extension。</p>}
          {extensions.map((ext) => (
            <div
              key={ext.name}
              className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  {ext.name}
                  <span className="text-[11px] font-normal text-muted-foreground">v{ext.version}</span>
                  <Badge variant={ext.enabled ? "success" : "secondary"}>
                    {ext.enabled ? "已启用" : "已停用"}
                  </Badge>
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{ext.description}</div>
              </div>
              <Button variant="outline" size="sm" onClick={() => void toggleExtension(ext)}>
                {ext.enabled ? "停用" : "启用"}
              </Button>
            </div>
          ))}
        </div>
      </Card>

      {dialog}
    </div>
  );
}
