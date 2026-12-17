"use client";

import React, { useEffect, useState } from "react";
import { Database } from "lucide-react";
import { adminApiRequest } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";

interface CollectionStat {
  name: string;
  document_count: number;
  index_count: number;
  indexes: string[];
}

export default function AdminDatabasePage() {
  const [dbName, setDbName] = useState("");
  const [collections, setCollections] = useState<CollectionStat[]>([]);

  useEffect(() => {
    adminApiRequest<{ database_name: string; collections: CollectionStat[] }>("/admin/database")
      .then((res) => {
        setDbName(res.database_name);
        setCollections(res.collections || []);
      })
      .catch(() => {});
  }, []);

  return (
    <AdminShell
      title="MongoDB Atlas / Database Inspector"
      subtitle={`Active database: ${dbName || "nutrivision_db"} (${collections.length} collections)`}
    >
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="h-4 w-4 text-indigo-600" />
            Collections & Indexes
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-3">Collection Name</th>
                <th className="p-3">Documents</th>
                <th className="p-3">Indexes</th>
                <th className="p-3">Index Names</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {collections.map((c) => (
                <tr key={c.name}>
                  <td className="p-3 font-mono font-semibold text-slate-900">{c.name}</td>
                  <td className="p-3"><Badge tone="indigo">{c.document_count}</Badge></td>
                  <td className="p-3">{c.index_count}</td>
                  <td className="p-3 font-mono text-[11px] text-slate-500">{c.indexes.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </AdminShell>
  );
}
