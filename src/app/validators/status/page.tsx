"use client"

import { Suspense, useState, useCallback, useEffect } from "react"
import Link from "next/link"
import { useNetwork } from "@/lib/contexts/network-context"
import { AvalancheService } from "@/lib/services/avalanche.service"
import { useRawJson } from "@/lib/hooks/use-raw-json"
import { useQueryParam } from "@/lib/hooks/use-query-param"
import { useNow } from "@/lib/hooks/use-now"
import { appLinks } from "@/lib/explorer-links"
import { ToolCard } from "@/components/tools/ToolCard"
import { FormField } from "@/components/tools/FormField"
import { LoadingButton } from "@/components/tools/LoadingButton"
import { DetailGrid } from "@/components/tools/DetailGrid"
import { InfoTooltip } from "@/components/tools/InfoTooltip"
import { CopyableId } from "@/components/tools/CopyableId"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion"
import { AlertTriangle, CircleCheck, XCircle, Info, CheckCircle2 } from "lucide-react"

import { TimeProgress } from "@/components/tools/TimeProgress"
import type { Validator, PeerInfo, HealthResult } from "@/lib/models/avalanche"
import { errorMessage, uptimeColor, REWARD_UPTIME_THRESHOLD } from "@/lib/utils"

interface Finding {
  severity: "ok" | "warning" | "critical" | "info"
  message: string
}

function FindingIcon({ severity }: { severity: Finding["severity"] }) {
  switch (severity) {
    case "ok":
      return <CircleCheck className="h-5 w-5 text-green-500 shrink-0" />
    case "warning":
      return <AlertTriangle className="h-5 w-5 text-yellow-500 shrink-0" />
    case "critical":
      return <XCircle className="h-5 w-5 text-red-500 shrink-0" />
    case "info":
      return <Info className="h-5 w-5 text-blue-500 shrink-0" />
  }
}

function generateFindings(
  validator: Validator,
  uptimePercent: number | null,
  peerInfo: PeerInfo | null,
  health: HealthResult | null,
  recoveryDays: number | null,
): Finding[] {
  const findings: Finding[] = []

  if (!validator.connected) {
    findings.push({
      severity: "critical",
      message: "Validator is currently offline as seen by this RPC node. Check that your node is running and port 9651 is accessible.",
    })
  }

  if (uptimePercent !== null) {
    if (uptimePercent >= REWARD_UPTIME_THRESHOLD && validator.connected) {
      findings.push({
        severity: "ok",
        message: `Validator uptime is healthy and above the ${REWARD_UPTIME_THRESHOLD}% reward threshold.`,
      })
    } else if (uptimePercent < REWARD_UPTIME_THRESHOLD && uptimePercent >= 85) {
      findings.push({
        severity: "warning",
        message: `Uptime is below the ${REWARD_UPTIME_THRESHOLD}% reward threshold.${recoveryDays !== null ? ` Estimated ${recoveryDays} days of continuous uptime needed to recover.` : ""}`,
      })
    } else if (uptimePercent < 85) {
      findings.push({
        severity: "critical",
        message: `Uptime is critically low (${uptimePercent.toFixed(2)}%). Validator is likely not earning rewards.${recoveryDays !== null ? ` Estimated ${recoveryDays} days of continuous uptime needed to recover.` : ""}`,
      })
    }
  }

  if (peerInfo) {
    const peerCount = parseInt(peerInfo.numPeers, 10)
    if (peerCount < 10) {
      findings.push({
        severity: "info",
        message: `The connected RPC node has a low peer count (${peerCount}). Uptime measurement may be less representative.`,
      })
    }
  }

  if (health && !health.healthy) {
    findings.push({
      severity: "info",
      message: "The connected RPC node reports unhealthy status. Uptime data may be unreliable.",
    })
  }

  if (validator.startTime) {
    const elapsed = Date.now() / 1000 - Number(validator.startTime)
    if (elapsed < 7 * 86400) {
      findings.push({
        severity: "info",
        message: "Validator has been staking for less than a week. Uptime may still be stabilizing.",
      })
    }
  }

  return findings
}

const recommendations = [
  "Ensure staking port (9651) is open and forwarded",
  "Set --public-ip or --public-ip-resolution-service correctly",
  "Monitor node resources (CPU, RAM, disk I/O)",
  "Maintain sufficient peers (target 20+)",
  "Keep node software up to date",
  "Consider a dedicated machine with stable internet",
  "Query uptime from your own node to compare perspectives (switch network in dropdown)",
]

function ValidatorStatusPageInner() {
  const { network } = useNetwork()
  const [param, setParam] = useQueryParam("nodeId")
  const [nodeID, setNodeID] = useState(param)
  const [validator, setValidator] = useState<Validator | null>(null)
  const [peerInfo, setPeerInfo] = useState<PeerInfo | null>(null)
  const [health, setHealth] = useState<HealthResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [fetched, setFetched] = useState(false)
  const { rawJson, clearRaw, captureRaw } = useRawJson()
  const now = useNow(60_000)

  const handleLookup = useCallback(async (id: string) => {
    setLoading(true)
    setError("")
    setValidator(null)
    setPeerInfo(null)
    setHealth(null)
    setFetched(false)
    clearRaw()
    try {
      const [validatorResult, peersResult, healthResult] = await Promise.allSettled([
        AvalancheService.getValidatorByNodeID(network.baseUrl, id),
        AvalancheService.getPeers(network.baseUrl),
        AvalancheService.healthCheck(network.baseUrl),
      ])

      if (validatorResult.status === "rejected") throw validatorResult.reason
      const result = validatorResult.value
      if (!result) {
        setError("Validator not found for the given Node ID.")
        setFetched(true)
        setLoading(false)
        return
      }
      setValidator(result)

      if (peersResult.status === "fulfilled") {
        setPeerInfo(peersResult.value)
      }
      if (healthResult.status === "fulfilled") {
        setHealth(healthResult.value)
      }

      captureRaw()
      setFetched(true)
    } catch (err) {
      setError(errorMessage(err, "Failed to fetch validator data"))
      setFetched(true)
    } finally {
      setLoading(false)
    }
  }, [network.baseUrl, clearRaw, captureRaw])

  // Deep links and back/forward: run whenever the URL param changes
  useEffect(() => {
    if (param && !network.plainRpc) Promise.resolve().then(() => handleLookup(param))
  }, [param, handleLookup, network.plainRpc])

  function handleSubmit() {
    const id = nodeID.trim()
    if (!id) return
    if (id === param) handleLookup(id)
    else setParam(id)
  }

  const uptimePercent = validator?.uptime
    ? parseFloat(validator.uptime)
    : null

  let recoveryDays: number | null = null
  let recoveryExceedsPeriod = false
  if (uptimePercent !== null && uptimePercent < REWARD_UPTIME_THRESHOLD && validator?.startTime) {
    const nowSec = now / 1000
    const elapsed = nowSec - Number(validator.startTime)
    const recoverySeconds = elapsed * (REWARD_UPTIME_THRESHOLD - uptimePercent) / (100 - REWARD_UPTIME_THRESHOLD)
    recoveryDays = Math.ceil(recoverySeconds / 86400)
    if (validator.endTime) recoveryExceedsPeriod = recoverySeconds > Number(validator.endTime) - nowSec
  }

  const findings = validator
    ? generateFindings(validator, uptimePercent, peerInfo, health, recoveryDays)
    : []

  return (
    <ToolCard
      title="Validator Status"
      description="Check uptime, diagnose issues, and get actionable recommendations for your validator."
      rawJson={rawJson}
    >
      {network.plainRpc ? (
        <p className="text-sm text-muted-foreground">
          Validator lookups are not supported on this network (plain RPC endpoint, C-Chain only).
        </p>
      ) : (
      <div className="space-y-6">
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); handleSubmit() }}>
          <FormField
            label="Node ID"
            id="node-id"
            value={nodeID}
            onChange={setNodeID}
            placeholder="NodeID-..."
            monospace
          />
          <LoadingButton type="submit" loading={loading}>
            Check Status
          </LoadingButton>
        </form>

        {error && <p className="text-destructive text-sm">{error}</p>}

        {fetched && validator && (
          <div className="space-y-6">
            {/* Section 1: Uptime Overview (always visible) */}
            <DetailGrid
              title="Uptime Overview"
              rpcMethod="platform.getCurrentValidators"
              columns={3}
              items={[
                {
                  label: "Uptime",
                  value: uptimePercent !== null ? (
                    <p className={`text-lg font-bold ${uptimeColor(uptimePercent)}`}>
                      {uptimePercent.toFixed(2)}%
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground">N/A</p>
                  ),
                },
                {
                  label: "Connected",
                  value: validator.connected ? (
                    <Badge variant="default">Online</Badge>
                  ) : (
                    <Badge variant="destructive">Offline</Badge>
                  ),
                },
                {
                  label: "Reward Eligible",
                  value: uptimePercent === null ? (
                    <span className="text-sm text-muted-foreground">N/A</span>
                  ) : uptimePercent >= REWARD_UPTIME_THRESHOLD ? (
                    <Badge variant="default">Yes</Badge>
                  ) : (
                    <Badge variant="destructive">No</Badge>
                  ),
                },
                {
                  label: "Node ID",
                  value: <CopyableId value={validator.nodeID} explorer="validator" className="font-mono text-sm" />,
                  fullWidth: true,
                },
              ]}
            />

            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <Link href={appLinks.validatorDashboard(validator.nodeID)}>Validator Dashboard</Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href={appLinks.delegators(validator.nodeID)}>Delegators</Link>
              </Button>
            </div>

            {/* Expandable diagnostics sections */}
            <Accordion type="multiple" defaultValue={["analysis", "connectivity", "findings", "recommendations"]}>
              {/* Section 2: Uptime Analysis */}
              <AccordionItem value="analysis">
                <AccordionTrigger className="text-lg font-semibold">
                  <span className="flex items-center gap-1.5">
                    Uptime Analysis
                    <InfoTooltip rpcMethod="platform.getCurrentValidators" />
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  <Card>
                    <CardContent className="pt-6 space-y-4">
                      {uptimePercent !== null && (
                        <div className="space-y-2">
                          <div className="flex items-baseline justify-between">
                            <p className="text-sm font-medium">Uptime</p>
                            <p className={`text-sm font-semibold ${uptimeColor(uptimePercent)}`}>
                              {uptimePercent.toFixed(2)}%
                            </p>
                          </div>
                          <div className="relative">
                            <div className="w-full h-3 bg-muted rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all bg-current ${uptimeColor(uptimePercent)}`}
                                style={{ width: `${Math.min(uptimePercent, 100)}%` }}
                              />
                            </div>
                            <div
                              className="absolute top-0 h-3 border-l-2 border-dashed border-foreground/50"
                              style={{ left: `${REWARD_UPTIME_THRESHOLD}%` }}
                            />
                            <div
                              className="absolute -bottom-4 text-[10px] text-muted-foreground"
                              style={{ left: `${REWARD_UPTIME_THRESHOLD}%`, transform: "translateX(-50%)" }}
                            >
                              {REWARD_UPTIME_THRESHOLD}%
                            </div>
                          </div>
                        </div>
                      )}

                      {validator.startTime && validator.endTime && (
                        <div className="pt-4 space-y-2">
                          <p className="text-sm font-medium">Staking Period</p>
                          <TimeProgress startTime={validator.startTime} endTime={validator.endTime} />
                          <p className="text-xs text-muted-foreground">
                            Total duration: {Math.round((Number(validator.endTime) - Number(validator.startTime)) / 86400)} days
                          </p>
                        </div>
                      )}

                      {uptimePercent !== null && uptimePercent < REWARD_UPTIME_THRESHOLD && recoveryDays !== null ? (
                        <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/5 p-3">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="h-4 w-4 text-yellow-500 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-sm font-medium">Recovery Estimate</p>
                              <p className="text-xs text-muted-foreground mt-1">
                                Approximately <span className="font-semibold text-foreground">{recoveryDays} days</span> of
                                continuous uptime needed to reach the {REWARD_UPTIME_THRESHOLD}% reward threshold.
                              </p>
                              {recoveryExceedsPeriod && (
                                <p className="text-xs text-destructive mt-1">
                                  This exceeds the remaining validation period, so the threshold cannot be reached before it ends.
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : uptimePercent !== null && uptimePercent >= REWARD_UPTIME_THRESHOLD ? (
                        <div className="rounded-lg border border-green-500/30 bg-green-500/5 p-3">
                          <div className="flex items-start gap-2">
                            <CircleCheck className="h-4 w-4 text-green-500 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-sm font-medium">On Track for Rewards</p>
                              <p className="text-xs text-muted-foreground mt-1">
                                Uptime is above the {REWARD_UPTIME_THRESHOLD}% threshold. Keep your node running to maintain eligibility.
                              </p>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                </AccordionContent>
              </AccordionItem>

              {/* Section 3: Network Connectivity */}
              <AccordionItem value="connectivity">
                <AccordionTrigger className="text-lg font-semibold">
                  <span className="flex items-center gap-1.5">
                    Network Connectivity
                    <InfoTooltip rpcMethod="info.peers / health.health" />
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="space-y-3">
                    <div className="rounded-lg border bg-muted/50 p-3 flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500 shrink-0" />
                      <p className="text-xs text-muted-foreground">
                        Shows info about the RPC node you are connected to, not the queried validator.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Card>
                        <CardContent className="pt-6">
                          <p className="text-xs text-muted-foreground mb-1">Peer Count</p>
                          <p className="text-lg font-semibold">
                            {peerInfo?.numPeers ?? "N/A"}
                          </p>
                        </CardContent>
                      </Card>
                      <Card>
                        <CardContent className="pt-6">
                          <p className="text-xs text-muted-foreground mb-1">Health Status</p>
                          {health ? (
                            <Badge variant={health.healthy ? "default" : "destructive"}>
                              {health.healthy ? "Healthy" : "Unhealthy"}
                            </Badge>
                          ) : (
                            <span className="text-sm text-muted-foreground">Unavailable</span>
                          )}
                        </CardContent>
                      </Card>
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>

              {/* Section 4: Diagnostic Findings */}
              <AccordionItem value="findings">
                <AccordionTrigger className="text-lg font-semibold">
                  Diagnostic Findings
                </AccordionTrigger>
                <AccordionContent>
                  <Card>
                    <CardContent className="pt-6">
                      {findings.length > 0 ? (
                        <ul className="space-y-3">
                          {findings.map((finding, i) => (
                            <li key={i} className="flex items-start gap-3">
                              <FindingIcon severity={finding.severity} />
                              <p className="text-sm">{finding.message}</p>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-muted-foreground">No findings to report.</p>
                      )}
                    </CardContent>
                  </Card>
                </AccordionContent>
              </AccordionItem>

              {/* Section 5: Recommendations */}
              <AccordionItem value="recommendations">
                <AccordionTrigger className="text-lg font-semibold">
                  Recommendations
                </AccordionTrigger>
                <AccordionContent>
                  <Card>
                    <CardContent className="pt-6">
                      <ul className="space-y-2">
                        {recommendations.map((rec, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <CheckCircle2 className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                            <p className="text-sm text-muted-foreground">{rec}</p>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>
        )}
      </div>
      )}
    </ToolCard>
  )
}

export default function ValidatorStatusPage() {
  const { network } = useNetwork()
  return (
    <Suspense fallback={null}>
      <ValidatorStatusPageInner key={network.id} />
    </Suspense>
  )
}
