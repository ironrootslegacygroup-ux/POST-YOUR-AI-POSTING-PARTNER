import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Shield, Users } from "lucide-react";
import { toast } from "sonner";
import { useLocation } from "wouter";

export default function AdminPanel() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const { data: users, refetch } = trpc.admin.listUsers.useQuery();
  const setTier = trpc.admin.setUserTier.useMutation({
    onSuccess: () => { toast.success("Tier updated"); refetch(); },
    onError: (err) => toast.error(err.message),
  });

  if (user?.role !== "admin") {
    return (
      <AppLayout>
        <div className="p-6 text-center">
          <Shield className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-muted-foreground">Admin access required</p>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="p-6 max-w-5xl mx-auto">
        <div className="mb-8 flex items-center gap-3">
          <Shield className="w-6 h-6 text-primary" />
          <div>
            <h1 className="font-heading text-2xl font-bold">Admin Panel</h1>
            <p className="text-muted-foreground text-sm">Manage users and subscription tiers</p>
          </div>
        </div>
        <Card className="bg-card border-border">
          <CardHeader>
            <CardTitle className="font-heading text-base flex items-center gap-2">
              <Users className="w-4 h-4 text-primary" />
              All Users ({users?.length ?? 0})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-muted-foreground text-xs">
                    <th className="text-left py-2 pr-4">User</th>
                    <th className="text-left py-2 px-4">Email</th>
                    <th className="text-left py-2 px-4">Role</th>
                    <th className="text-left py-2 px-4">Tier</th>
                    <th className="text-left py-2 px-4">Onboarded</th>
                    <th className="text-left py-2 pl-4">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users?.map((u) => (
                    <tr key={u.id} className="border-b border-border/50">
                      <td className="py-3 pr-4 font-medium">{u.name ?? "—"}</td>
                      <td className="py-3 px-4 text-muted-foreground">{u.email ?? "—"}</td>
                      <td className="py-3 px-4">
                        <Badge className={u.role === "admin" ? "bg-primary/10 text-primary border-primary/20" : "bg-muted text-muted-foreground"}>
                          {u.role}
                        </Badge>
                      </td>
                      <td className="py-3 px-4">
                        <Badge className={
                          u.tier === "top_tier" ? "bg-chart-3/20 text-chart-3 border-chart-3/30" :
                          u.tier === "pro" ? "bg-primary/20 text-primary border-primary/30" :
                          "bg-muted text-muted-foreground"
                        }>
                          {u.tier}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 text-muted-foreground">{u.onboardingCompleted ? "✓" : "—"}</td>
                      <td className="py-3 pl-4">
                        <Select
                          value={u.tier}
                          onValueChange={(val) => setTier.mutate({ userId: u.id, tier: val as "starter" | "pro" | "top_tier" })}
                        >
                          <SelectTrigger className="w-32 h-7 text-xs bg-input border-border">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="starter">Starter</SelectItem>
                            <SelectItem value="pro">Pro</SelectItem>
                            <SelectItem value="top_tier">Top Tier</SelectItem>
                          </SelectContent>
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}

