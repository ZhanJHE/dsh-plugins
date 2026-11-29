/**
 * Pure aggregation helpers shared by the five Web snapshots.
 * Keeping row construction and series arithmetic in one place prevents the
 * token total from drifting between /today, /history, /sources and /audit.
 */
import { SEP, addSums, emptySums, totalOf } from './scan.js'

export function sourceRow(endpoints, key, sums, extra) {
  const facts = endpoints.facts(key)
  const total = totalOf(sums)
  const prompt = sums.m + sums.h
  return {
    ...facts,
    selectKey: `e:${key}`,
    total,
    inputMiss: sums.m,
    inputHit: sums.h,
    output: sums.o,
    cacheWrite: sums.cw,
    inputChars: sums.ic,
    outputChars: sums.oc,
    requests: sums.n,
    cacheHitRate: prompt > 0 ? sums.h / prompt : null,
    tokensPerRequest: sums.n > 0 ? Math.round(total / sums.n) : 0,
    first: extra ? extra.first : null,
    last: extra ? extra.last : null,
    series: extra && extra.series ? extra.series : undefined,
  }
}

export function modelRow(model, endpoint, sums, extra) {
  const total = totalOf(sums)
  const prompt = sums.m + sums.h
  return {
    key: model,
    model,
    endpoint,
    label: model,
    selectKey: `m:${endpoint}${SEP}${model}`,
    total,
    inputMiss: sums.m,
    inputHit: sums.h,
    output: sums.o,
    cacheWrite: sums.cw,
    inputChars: sums.ic,
    outputChars: sums.oc,
    requests: sums.n,
    cacheHitRate: prompt > 0 ? sums.h / prompt : null,
    tokensPerRequest: sums.n > 0 ? Math.round(total / sums.n) : 0,
    first: extra ? extra.first : null,
    last: extra ? extra.last : null,
    series: extra && extra.series ? extra.series : undefined,
  }
}

export function emptyAggregate(keys) {
  return {
    sums: emptySums(),
    first: null,
    last: null,
    series: keys.map(date => ({ date, total: 0, inputMiss: 0, inputHit: 0, output: 0 })),
  }
}

export function addToAggregate(aggregate, day, position, sums) {
  addSums(aggregate.sums, sums)
  if (!aggregate.first || day < aggregate.first) aggregate.first = day
  if (!aggregate.last || day > aggregate.last) aggregate.last = day
  const point = aggregate.series[position]
  if (point) {
    point.inputMiss += sums.m
    point.inputHit += sums.h
    point.output += sums.o
    point.total += totalOf(sums)
  }
}

export function emptyPoint(date) {
  return {
    date,
    inputMiss: 0,
    inputHit: 0,
    output: 0,
    cacheWrite: 0,
    total: 0,
    inputChars: 0,
    outputChars: 0,
    requests: 0,
  }
}
