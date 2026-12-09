"use client";

import { useQuery } from "@tanstack/react-query";
import { Wrench } from "lucide-react";
import type { SkillDescriptor } from "@workbench/shared";
import { apiClient } from "../../../lib/api.ts";
import { queryKeys } from "../../../lib/query.ts";
import { Badge } from "../../../components/ui/badge.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { PageHeader } from "../../../components/ui/page-header.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table.tsx";

export default function AdminSkillsPage() {
  const skillsQuery = useQuery({ queryKey: queryKeys.admin.skills, queryFn: () => apiClient.admin.skills() });
  const skills = skillsQuery.data ?? [];

  return (
    <div className="mx-auto grid w-full max-w-[1600px] gap-5">
      <PageHeader
        title="Skill 清单"
        description="一期 Skill 内容走服务器文件维护（resources/skills），本页只读；修改 SKILL.md 后对新建会话生效。"
        actions={<Badge variant="secondary">{skills.length}</Badge>}
      />

      <Card className="p-2 sm:p-4">
        {skillsQuery.isLoading ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="h-10 w-full" />
            ))}
          </div>
        ) : skills.length === 0 ? (
          <EmptyState
            icon={<Wrench className="size-5" />}
            title="resources/skills 下暂无 skill"
            description="把 Skill 目录放到 resources/skills/<name>/SKILL.md 后刷新本页。"
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名称</TableHead>
                <TableHead>描述</TableHead>
                <TableHead>被能力引用</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {skills.map((skill: SkillDescriptor) => (
                <TableRow key={skill.name}>
                  <TableCell className="font-mono whitespace-nowrap font-medium">{skill.name}</TableCell>
                  <TableCell className="max-w-xl text-xs text-muted-foreground">{skill.description}</TableCell>
                  <TableCell>
                    {skill.referencedBy.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {skill.referencedBy.map((name) => (
                          <Badge key={name} variant="secondary">
                            {name}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
