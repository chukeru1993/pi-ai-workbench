import { Placeholder } from "../Placeholder.tsx";

export default function AdminAuditPage() {
  return (
    <div className="grid gap-5">
      <header>
        <h1 className="text-lg font-semibold">审计与运行状态</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          登录、任务、上传、方案提交/审核、能力发布等审计记录查询；活跃会话与任务统计；模型凭证配置状态与轮换入口。
        </p>
      </header>
      <Placeholder
        title="审计与运行状态"
        stage="M5"
        description="后端 audit_logs 已在记录登录、任务、上传、方案与能力操作；本页将提供筛选查询、活跃会话统计与凭证状态（不显示明文）。"
      />
    </div>
  );
}
