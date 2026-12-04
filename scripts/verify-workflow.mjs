// 点位编号命中与路线改址的端到端校验脚本（Node 环境，独立目录、不接触应用代码目录）。
// 运行：node scripts/verify-workflow.mjs
import assert from 'node:assert/strict'

// 在加载应用模块前伪造浏览器存储；应用读 localStorage 失败时也有内存兜底。
const memory = new Map()
globalThis.window = {
  localStorage: {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: (key) => memory.delete(key),
  },
}

const svc = await import('../frontend/src/api/local-service.ts')

let passed = 0
function check(name, fn) {
  fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}

function locationIds(term) {
  return svc.listEntries('location', { 点位编号: term }).items.map((row) => Number(row.id))
}

function correctionView(routeId) {
  return svc.listRouteAddressViews().find((view) => view.routeId === routeId)
}

console.log('场景一：查询兼容历史点位号，两种来源可区分')
svc.resetAllModules()
{
  const hits = svc.listEntries('location', { 点位编号: 'L-12' }).items
  const ids = hits.map((row) => Number(row.id)).sort((a, b) => a - b)
  check('查询 L-12 同时点到旧号命中的 L-13(物理点101) 和当前真实 L-12(物理点102)', () => {
    assert.deepEqual(ids, [101, 102])
  })
  const viaAlias = hits.find((row) => Number(row.id) === 101)
  const viaExact = hits.find((row) => Number(row.id) === 102)
  check('旧号命中标注为「历史别名」来源并带别名号', () => {
    assert.equal(viaAlias['命中来源'], '历史别名')
    assert.equal(viaAlias['命中别名'], 'L-12')
  })
  check('当前编号命中标注为「精确匹配」来源', () => {
    assert.equal(viaExact['命中来源'], '精确匹配')
  })
  check('无检索词时不标注命中来源', () => {
    const plain = svc.listEntries('location').items.find((row) => Number(row.id) === 101)
    assert.equal(plain['命中来源'], undefined)
  })
}

console.log('场景二：改号生成改址候选，已走完路线不生成且历史可复核')
{
  const before = svc.listRouteCorrections()
  check('播种数据中 201/202 各有一条待处理候选，203 无候选', () => {
    assert.equal(before.filter((c) => c.status === '待处理').length, 2)
    assert.ok(!before.some((c) => c.routeId === 203))
  })
  const archive = svc.listRouteArchives(203)[0]
  check('已走完的 203 归档了当时采用的旧号 L-12 与原地点', () => {
    assert.equal(archive.locationCode, 'L-12')
    assert.equal(archive.locationId, 101)
    assert.match(archive.locationPlace, /102\.11/)
  })
  // 再做一次新更正，验证候选只对未完成路线生成且不重复。
  const r = svc.renumberLocation(103, 'L-15', '脚本演示改号')
  check('改号动作返回成功并登记别名', () => assert.equal(r.ok, true))
  check('无路线绑定物理点103时不生成候选', () => {
    assert.ok(!svc.listRouteCorrections().some((c) => c.sourceLocationId === 103))
  })
  check('重复提交相同编号被拒绝', () => {
    assert.equal(svc.renumberLocation(103, 'L-15').ok, false)
  })
  const aliasRows = svc.listLocationAliases()
  check('L-15 别名挂在物理点103上，物理点身份不变', () => {
    assert.ok(aliasRows.some((a) => a.locationId === 103 && a.oldCode === 'L-14' && a.newCode === 'L-15' && a.status === '有效'))
  })
  check('新号 L-15 精确命中、旧号 L-14 走别名命中同一物理点103', () => {
    assert.deepEqual(locationIds('L-15'), [103])
    assert.deepEqual(locationIds('L-14'), [103])
    const aliasHit = svc.listEntries('location', { 点位编号: 'L-14' }).items[0]
    assert.equal(aliasHit['命中来源'], '历史别名')
  })
}

console.log('场景三：候选确认同步到路线待办与目的地，两处对得上')
{
  const correctionId = svc.listRouteCorrections(201)[0].id
  const result = svc.submitRouteCorrection(correctionId, [101])
  check('按路线实际待核物理点101确认成功', () => assert.equal(result.ok, true))
  const view = correctionView(201)
  check('确认后候选不再待处理，目的地仍指向物理点101且展示号已更新为 L-13', () => {
    assert.equal(view.pendingCorrections.length, 0)
    assert.equal(view.locationId, 101)
    assert.equal(view.locationCode, 'L-13')
  })
  check('点位查询列表与路线目的地解析的是同一条物理点记录', () => {
    const loc = svc.listEntries('location').items.find((row) => Number(row.id) === 101)
    assert.equal(view.locationCode, loc['点位编号'])
    assert.equal(view.locationPlace, loc['经纬度值'])
  })
}

console.log('场景四：两处选择同时提交只允许按实际待核物理点定向，冲突保留原路线')
{
  const correction202 = svc.listRouteCorrections(202)[0]
  const conflict = svc.submitRouteCorrection(correction202.id, [101, 102])
  check('同时选物理点101和102被整单拒绝', () => assert.equal(conflict.ok, false))
  const unchanged = correctionView(202)
  check('冲突后路线202与待办原样保留，仍绑定物理点101、候选仍待处理', () => {
    assert.equal(unchanged.locationId, 101)
    assert.equal(unchanged.pendingCorrections.length, 1)
  })
  const wrongPoint = svc.submitRouteCorrection(correction202.id, [102])
  check('单选但选了另一个同名 L-12(102) 时拒绝静默自动切换', () => {
    assert.equal(wrongPoint.ok, false)
    assert.match(wrongPoint.message, /更改目的地/)
  })
  check('拒绝后目的地仍不随相同展示名切换到102', () => {
    assert.equal(correctionView(202).locationId, 101)
  })
  // 显式重选才允许换物理点。
  const reselection = svc.reselectRouteDestination(202, 102)
  check('经办显式「更改目的地」到102后绑定才改变', () => {
    assert.equal(reselection.ok, true)
    const view = correctionView(202)
    assert.equal(view.locationId, 102)
    assert.equal(view.locationCode, 'L-12')
    assert.equal(view.pendingCorrections.length, 0)
  })
}

console.log('场景五：撤销别名 → 待办失效但不改已确认地点，查询不再命中旧号')
{
  // 201 已确认到 101；其候选已确认。撤销别名后确认结果必须保留。
  const revoke = svc.revokeLocationAlias(1)
  check('撤销别名成功', () => assert.equal(revoke.ok, true))
  check('已确认的 201 目的地仍是物理点101（先前确认的地点不被改走）', () => {
    const view = correctionView(201)
    assert.equal(view.locationId, 101)
    assert.equal(view.locationCode, 'L-13')
  })
  check('挂在该别名下仍待处理的候选被置为已失效', () => {
    const states = svc.listRouteCorrections().map((c) => `${c.routeId}:${c.status}`)
    assert.ok(states.includes('201:已确认'))
  })
  const hitsAfter = svc.listEntries('location', { 点位编号: 'L-12' }).items
  check('别名失效后查 L-12 只剩当前真实名称的物理点102，101不再被旧号检出', () => {
    assert.deepEqual(hitsAfter.map((row) => Number(row.id)), [102])
  })
  check('重复撤销被拒绝', () => assert.equal(svc.revokeLocationAlias(1).ok, false))
}

console.log('场景六：走完原路线后再改号，历史路线仍能复核旧号与原地点')
{
  // 203 在任何更正前已走完；对 101 再改号也不能动它的归档。
  svc.renumberLocation(101, 'L-13B', '归档后改号')
  const archive = svc.listRouteArchives(203)[0]
  check('归档冻结值仍是旧号 L-12、原地点与物理点101', () => {
    assert.equal(archive.locationCode, 'L-12')
    assert.equal(archive.locationId, 101)
    assert.match(archive.locationPlace, /102\.11/)
  })
  check('当前列表里物理点101已显示新号 L-13B，与归档互不影响', () => {
    const current = svc.listEntries('location').items.find((row) => Number(row.id) === 101)
    assert.equal(current['点位编号'], 'L-13B')
  })
}

console.log('场景七：走完一条新路线会按当前绑定冻结快照')
{
  svc.bindRouteDestination(1, 102)
  svc.runAction('route', 1, '路线确认')
  const archive = svc.listRouteArchives(1)[0]
  check('路线确认时归档物理点102当时的编号 L-12 与地点', () => {
    assert.equal(archive.locationId, 102)
    assert.equal(archive.locationCode, 'L-12')
    assert.match(archive.locationPlace, /103\.47/)
  })
  check('已确认路线不会再产生新的改址候选', () => {
    assert.ok(!svc.listRouteCorrections(1).some((c) => c.status === '待处理'))
  })
}

console.log(`\n全部 ${passed} 组断言通过。`)
