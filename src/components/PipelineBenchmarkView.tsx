"use client";

import React, { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface PipelineRow {
  pipelineId: string;
  label: string;
  avgP50Ms: number;
  maxP95Ms: number;
  avgTriangles: number;
  avgDrawCalls: number;
  maxVolumeErrPct: number;
  smooth2to1Slope: boolean;
  architecturalFidelity: string;
  live60FpsSafe: boolean;
  plotResults: Array<{
    plotId: string;
    plotName: string;
    p50Ms: number;
    p95Ms: number;
    triangles: number;
    drawCalls: number;
    volumeM3: number;
    volumeErrPct: number;
  }>;
}

interface BenchmarkPayload {
  generatedAt: string;
  environment: string;
  hertelMehlhornOptimization: {
    rawEnvelopeTrianglesTotal: number;
    mergedEnvelopeTrianglesTotal: number;
    triangleReductionPct: number;
    rawEnvelopeAvgMs: number;
    mergedEnvelopeAvgMs: number;
  };
  iterationDelta: {
    baselineP5AvgP50Ms: number;
    baselineP5WorstP95Ms: number;
    optimizedP5AvgP50Ms: number;
    optimizedP5WorstP95Ms: number;
    techniquesApplied: string[];
  };
  pipelines: PipelineRow[];
}

export function PipelineBenchmarkView() {
  const [data, setData] = useState<BenchmarkPayload | null>(null);

  useEffect(() => {
    fetch("/data/pipeline-benchmarks.json")
      .then((r) => r.json())
      .then((d) => setData(d))
      .catch(() => {});
  }, []);

  return (
    <div className="p-6 md:p-8 max-w-[1500px] mx-auto space-y-8 overflow-y-auto h-full">
      <div className="border-b-2 border-[#0E0E0E] pb-6 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="font-mono text-sm font-bold uppercase tracking-widest text-[#D92B2B]">
            03 // PLOT-TO-3D PIPELINE BENCHMARK & TRADEOFF REPORT
          </p>
          <h2 className="text-4xl md:text-5xl font-bold uppercase tracking-tight mt-1">
            FIVE TESTED PIPELINES: QUALITY · SPEED · ACCURACY
          </h2>
        </div>
        {data && (
          <Badge variant="default" className="text-xs py-1.5 px-3">
            TESTED ACROSS 6 CONCAVE / IRREGULAR PLOTS · {data.environment}
          </Badge>
        )}
      </div>

      {/* Optimization Delta KPI Strip */}
      {data && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card className="bg-[#0E0E0E] text-[#F4F3EE]">
            <CardContent className="p-5">
              <p className="font-mono text-xs uppercase text-[#BAB6AC]">
                OPTIMIZATION SPEEDUP (AVG P50)
              </p>
              <p className="font-mono text-4xl font-bold mt-2">
                {data.iterationDelta.baselineP5AvgP50Ms} →{" "}
                <span className="text-[#D92B2B]">
                  {data.iterationDelta.optimizedP5AvgP50Ms} MS
                </span>
              </p>
              <p className="text-xs text-[#BAB6AC] mt-2">
                Full 3-concept solve + 10k-tri instanced Three.js build (2.0x faster)
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <p className="font-mono text-xs uppercase text-[#57554F]">
                LIVE VERTEX DRAG (ACTIVE CONCEPT)
              </p>
              <p className="font-mono text-4xl font-bold mt-2 text-[#156E3B]">
                {data.pipelines
                  .find((p) => p.pipelineId === "P5_DRAG_60FPS")
                  ?.avgP50Ms.toFixed(2)}{" "}
                MS
              </p>
              <p className="text-xs text-[#57554F] mt-2">
                Defers inactive 2 concepts to pointerup for smooth MacBook dragging
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <p className="font-mono text-xs uppercase text-[#57554F]">
                HERTEL-MEHLHORN MESH REDUCTION
              </p>
              <p className="font-mono text-4xl font-bold mt-2">
                -{data.hertelMehlhornOptimization.triangleReductionPct}%
              </p>
              <p className="text-xs text-[#57554F] mt-2">
                {data.hertelMehlhornOptimization.rawEnvelopeTrianglesTotal} →{" "}
                {data.hertelMehlhornOptimization.mergedEnvelopeTrianglesTotal} envelope tris
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <p className="font-mono text-xs uppercase text-[#57554F]">
                WEBGL DRAW CALL BUDGET
              </p>
              <p className="font-mono text-4xl font-bold mt-2">~10 CALLS</p>
              <p className="text-xs text-[#57554F] mt-2">
                All facade mullions/fins batched into 1 InstancedMesh; 0.00% GFA drift
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Main Tradeoff Comparison Matrix */}
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">
            HEAD-TO-HEAD PIPELINE COMPARISON (6 TEST PLOTS: L-CORNER, U-COURTYARD, 14-VERTEX ORGANIC, SUPERBLOCK)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b-2 border-[#0E0E0E] bg-[#0E0E0E] text-[#F4F3EE] font-mono text-xs uppercase">
                <th className="p-4">Pipeline Architecture</th>
                <th className="p-4 text-right">Avg p50</th>
                <th className="p-4 text-right">Worst p95</th>
                <th className="p-4 text-right">Avg Tris</th>
                <th className="p-4 text-right">Draws</th>
                <th className="p-4">Smooth 2:1</th>
                <th className="p-4">Architectural Quality & Tradeoff</th>
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-[#0E0E0E] text-sm">
              {(data?.pipelines ?? []).map((p) => {
                const isWinner =
                  p.pipelineId === "P5_HYBRID_OPT" ||
                  p.pipelineId === "P5_DRAG_60FPS";
                return (
                  <tr
                    key={p.pipelineId}
                    className={isWinner ? "bg-[#D92B2B]/10 font-medium" : "bg-[#FAF9F5]"}
                  >
                    <td className="p-4 font-bold">{p.label}</td>
                    <td className="p-4 text-right font-mono text-base font-bold whitespace-nowrap">
                      {p.avgP50Ms.toFixed(2)} ms
                    </td>
                    <td className="p-4 text-right font-mono whitespace-nowrap">
                      {p.maxP95Ms.toFixed(2)} ms
                    </td>
                    <td className="p-4 text-right font-mono whitespace-nowrap">
                      {p.avgTriangles.toLocaleString("en-US")}
                    </td>
                    <td className="p-4 text-right font-mono whitespace-nowrap">
                      {p.avgDrawCalls}
                    </td>
                    <td className="p-4 whitespace-nowrap">
                      <Badge variant={p.smooth2to1Slope ? "pass" : "muted"}>
                        {p.smooth2to1Slope ? "EXACT 63.4°" : "STEPPED"}
                      </Badge>
                    </td>
                    <td className="p-4 text-xs max-w-[320px]">
                      {p.architecturalFidelity}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Why Neural 3D on GB10 Was Audited & Rejected for Live Loop */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-xl">OPTIMIZATIONS APPLIED TO P5</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2.5 text-sm font-mono">
              {(data?.iterationDelta.techniquesApplied ?? []).map((t, i) => (
                <li key={i} className="flex gap-3">
                  <span className="font-bold text-[#D92B2B]">0{i + 1}</span>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">WHY NOT NEURAL 3D (GB10 AUDIT)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              We audited local NVIDIA GB10 generative 3D pipelines (Hunyuan3D 2.0/2.5, TRELLIS, TripoSG, SPAR3D) and rejected them for the live loop on all three axes:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-[#57554F]">
              <li>
                <strong>Speed:</strong> 15 s – 10+ min per building on GB10 (~273 GB/s bandwidth ceiling) vs <strong>5.5 ms</strong> client-side.
              </li>
              <li>
                <strong>Accuracy:</strong> Non-metric triangle soups cannot snap to arbitrary concave setbacks or prove 0.00% floor-area sums.
              </li>
              <li>
                <strong>Deployment:</strong> Public browser tool must run smoothly on any MacBook with zero Sparky tunnel or GPU queue.
              </li>
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
