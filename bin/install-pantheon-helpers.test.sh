#!/bin/bash
# Isolated passive packaging fixture: every destination and executable is explicit.
set -euo pipefail
cd "$(dirname "$0")/.."
PYTHONDONTWRITEBYTECODE=1 python3 - <<'PY'
import json, os, pathlib, shutil, stat, subprocess, tempfile

repo = pathlib.Path.cwd()
with tempfile.TemporaryDirectory(prefix='pantheon-install-', dir=os.environ.get('TMPDIR', '/tmp/opencode')) as tmp:
    root = pathlib.Path(tmp)
    source = root/'source'
    # Copy production inputs and installer only, never fixtures/private notes.
    files = ['bin/install-pantheon-helpers', 'bin/install-remind-wrappers',
             'bin/standup-intake', 'bin/pantheon-state', 'bin/pantheon-status', 'bin/pantheon-check',
             'bin/pantheon_ops/__init__.py', 'bin/pantheon_ops/state.py',
             'bin/pantheon_ops/native.py', 'bin/pantheon_ops/monitor.py',
             'laptop/seneca-standup', 'laptop/seneca-standup.service', 'laptop/seneca-standup.timer',
             'server/pantheon-check.service', 'server/pantheon-check.timer']
    files += ['bin/remind-impl/'+n for n in ['remind', 'remind-in', 'remind-cron', 'remind-list', 'remind-rm', 'remind-lib']]
    files += ['plugins/pantheon-message-guard/'+n for n in ['index.ts', 'validator.ts', 'package.json', 'openclaw.plugin.json', 'README.md']]
    files += ['bin/pantheon_ops/portfolio.py', 'server/pantheon-portfolio.service']
    files += ['plugins/pantheon-portfolio/'+n for n in ['index.ts','queries.ts','package.json','openclaw.plugin.json']]
    files += ['bin/pantheon-calendar', 'bin/pantheon_ops/calendar_context.py',
              'bin/pantheon_ops/calendar_schedule.py', 'bin/pantheon_ops/calendar_series.py']
    dialogue_files = ['index.ts','notes.ts','controls.ts','limits.ts','voice.ts','timer.ts','tasks.ts','package.json','openclaw.plugin.json']
    files += ['plugins/pantheon-dialogue/'+n for n in dialogue_files]
    for name in files:
        dest = source/name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(repo/name, dest)
    fakebin = root/'fakebin'; fakebin.mkdir()
    native_log = root/'native.log'
    # Any implicit activation/native call makes the fixture fail.
    for name in ['systemctl', 'openclaw', 'bun', 'npm', 'ssh', 'opencode']:
        p = fakebin/name
        p.write_text('#!/bin/sh\necho forbidden >> "$FORBIDDEN_LOG"\nexit 99\n'); p.chmod(0o755)
    env = dict(os.environ, PATH=str(fakebin)+':'+os.environ['PATH'], FORBIDDEN_LOG=str(native_log), PYTHONDONTWRITEBYTECODE='1')
    installer = source/'bin/install-pantheon-helpers'
    def run(*args, code=0, extra=None):
        result = subprocess.run(list(map(str,args)), env=dict(env, **(extra or {})), capture_output=True, text=True, timeout=15)
        assert result.returncode == code, (args, result.returncode, result.stdout, result.stderr)
        return result
    def install(mode, dest, units=None, code=0):
        return run('bash', installer, mode, dest, *([units] if units else []), code=code)
    # A late missing input must fail before even creating the destination.
    missing = source/'bin/pantheon_ops/monitor.py'
    saved = missing.read_bytes(); missing.unlink()
    install('server', root/'missing-bin', root/'missing-units', code=2)
    assert not (root/'missing-bin').exists() and not (root/'missing-units').exists()
    missing.write_bytes(saved)
    for mode, name in [('laptop','laptop/seneca-standup.timer'), ('plugin','plugins/pantheon-message-guard/openclaw.plugin.json'),
                       ('dialogue','bin/pantheon_ops/calendar_schedule.py'),
                       ('dialogue','bin/pantheon_ops/calendar_series.py'),
                       ('dialogue-plugin','plugins/pantheon-dialogue/voice.ts'),
                       ('dialogue-plugin','plugins/pantheon-dialogue/limits.ts'),
                       ('dialogue-plugin','plugins/pantheon-dialogue/timer.ts'),
                       ('dialogue-plugin','plugins/pantheon-dialogue/tasks.ts')]:
        missing = source/name; saved = missing.read_bytes(); missing.unlink()
        dest, unitdest = root/(mode+'-missing'), root/(mode+'-missing-units')
        install(mode, dest, unitdest if mode == 'laptop' else None, code=2)
        assert not dest.exists() and not unitdest.exists()
        missing.write_bytes(saved)
    install('server', 'relative', root/'units', code=2)
    server, units = root/'server-bin', root/'server-units'
    (server/'remind-impl').mkdir(parents=True)
    owner = server/'remind-impl/owner-chat'; owner.write_text('123456789\n'); owner.chmod(0o600)
    wrapper = server/'remind'; wrapper.write_text('preexisting owner wrapper\n'); wrapper.chmod(0o750)
    before = (owner.read_bytes(), owner.stat().st_mode, wrapper.read_bytes(), wrapper.stat().st_mode)
    install('server', server, units)
    assert before == (owner.read_bytes(), owner.stat().st_mode, wrapper.read_bytes(), wrapper.stat().st_mode)
    assert sorted(p.name for p in (server/'pantheon_ops').iterdir()) == ['__init__.py','monitor.py','native.py','state.py']
    assert sorted(p.name for p in units.iterdir()) == ['pantheon-check.service','pantheon-check.timer']
    for p in server.rglob('*'):
        if p.is_file() and p not in (owner, wrapper):
            expected = 0o644 if p.suffix == '.py' or p.name == 'remind-lib' else 0o755
            assert stat.S_IMODE(p.stat().st_mode) == expected, p
    assert all(stat.S_IMODE(p.stat().st_mode) == 0o644 for p in units.iterdir())
    # Existing wrapper generator still pins agent and defaults to the same path.
    generated = root/'agent-wrappers'
    clean = dict(env); clean.pop('REMIND_IMPL_DIR', None)
    result = subprocess.run([str(server/'install-remind-wrappers'), 'seneca', str(generated)], env=clean, capture_output=True, timeout=5)
    assert result.returncode == 0
    assert (generated/'remind-in').read_text() == '#!/bin/sh\nexec /home/openclaw/bin/remind-impl/remind-in seneca "$@"\n'
    # Real installed entrypoints resolve their adjacent production imports.
    run(server/'pantheon-state', '--state-dir', root/'state', 'status', '2026-11-12')
    run(server/'standup-intake', 'not-a-date', code=2)
    assert not (root/'state').exists()
    fake = root/'fake-native'
    fake.write_text('''#!/usr/bin/env python3
import json, sys
args = sys.argv[1:]
if args == ['agents','list','--json']: value = [{'id':'main','isDefault':True}]
elif args == ['cron','list','--all','--json']: value = {'jobs':[]}
elif args == ['cron','runs','--all','--limit','125','--offset','0','--sort','desc']: value = {'entries':[], 'total':0, 'offset':0, 'limit':125, 'hasMore':False, 'nextOffset':None}
else: raise SystemExit(99)
print(json.dumps(value))
'''); fake.chmod(0o755)
    common = ['--json','--state-dir',root/'state','--workspace',root/'workspace','--owner-chat-file',owner,'--native-executable',fake]
    run(server/'pantheon-status', *common)
    assert not (root/'state').exists()
    run(server/'pantheon-check', *common, code=2)  # no implicit baseline or send
    assert not (root/'state/monitor/state.json').exists()  # checker may create its lock
    laptop, laptop_units = root/'laptop-bin', root/'laptop-units'
    install('laptop', laptop, laptop_units)
    assert sorted(p.name for p in (laptop/'pantheon_ops').iterdir()) == ['__init__.py','state.py']
    assert sorted(p.name for p in laptop_units.iterdir()) == ['seneca-standup.service','seneca-standup.timer']
    assert all(stat.S_IMODE(p.stat().st_mode) == 0o644 for p in laptop_units.iterdir())
    for p in laptop.rglob('*'):
        if p.is_file(): assert stat.S_IMODE(p.stat().st_mode) == (0o644 if p.suffix == '.py' else 0o755), p
    run(laptop/'seneca-standup', '--status', extra={'SENECA_STATE_HELPER':str(laptop/'pantheon-state'), 'SENECA_STATE_DIR':str(root/'laptop-state'), 'SENECA_DATE':'2026-11-12'})
    assert not (root/'laptop-state').exists()
    plugin = root/'plugin-package'
    install('plugin', plugin)
    assert sorted(p.name for p in plugin.iterdir()) == ['README.md','index.ts','openclaw.plugin.json','package.json','validator.ts']
    assert all(stat.S_IMODE(p.stat().st_mode) == 0o644 for p in plugin.iterdir())
    ops, ops_units = root/'portfolio-bin', root/'portfolio-units'
    install('portfolio-monitor', ops, ops_units)
    assert sorted(p.name for p in (ops/'pantheon_ops').iterdir()) == ['__init__.py','native.py','portfolio.py','state.py']
    assert [p.name for p in ops_units.iterdir()] == ['pantheon-portfolio.service']
    private_plugin = root/'portfolio-plugin'
    install('portfolio-plugin', private_plugin)
    assert sorted(p.name for p in private_plugin.iterdir()) == ['index.ts','openclaw.plugin.json','package.json','queries.ts']
    dialogue = root/'dialogue'
    install('dialogue', dialogue)
    assert sorted(p.name for p in (dialogue/'pantheon_ops').iterdir()) == [
        '__init__.py', 'calendar_context.py', 'calendar_schedule.py', 'calendar_series.py']
    assert all(stat.S_IMODE(p.stat().st_mode) == 0o644 for p in (dialogue/'pantheon_ops').iterdir())
    def calendar(**args):
        result = subprocess.run([dialogue/'pantheon-calendar', '--state-dir', root/'calendar'], env=env,
                                cwd=root, text=True, capture_output=True, check=True, timeout=5,
                                input=json.dumps(dict(owner='123', calendar='primary', **args)))
        return json.loads(result.stdout)
    assert calendar(action='context') == {'ask': 'target'}
    # Exercise the installed series planner with synthetic evidence, stopping at preview.
    preview = calendar(action='schedule', request='m38', summary='Call', timeZone='Asia/Tomsk',
                       startDate='2027-03-01', through='2027-03-31',
                       rules=[dict(item='mon', days=['MO'], start='11:00', end='11:30'),
                              dict(item='rest', days=['TU','WE','TH','FR'], start='11:15', end='11:30')],
                       years={'2027': dict(verified=True, source='Russian fixture', daysOff=['2027-03-08'], workingDays=[])})
    assert preview['status'] == 'confirm', preview
    rules = {rule['item']: rule for rule in preview['preview']['rules']}
    assert set(rules) == {'mon', 'rest'} and rules['mon']['skipped'] == ['2027-03-08']
    assert len({rule['receiptRef'] for rule in rules.values()}) == 2
    install('dialogue-plugin', root/'dialogue-plugin')
    assert sorted(p.name for p in (root/'dialogue-plugin').iterdir()) == sorted(dialogue_files)
    assert all(stat.S_IMODE(p.stat().st_mode) == 0o644 for p in (root/'dialogue-plugin').iterdir())
    shared = ['__init__.py', 'hestia_access.py', 'hestia_availability.py', 'hestia_calendar.py', 'hestia_memory.py', 'hestia_state.py']
    hestia = shared + ['hestia_bridge.py','hestia_budget.py','hestia_jobs.py','hestia_media.py','hestia_watches.py']
    package = ['package.json','openclaw.plugin.json','marked.esm.js','marked.LICENSE'] + [name+'.ts' for name in
        'index bridge availability plans providers admission agreements context contracts media photos outbound formatting rates research maps flights flight-drafts films shopping offers scheduler limits'.split()]
    providers=[n for n in shared if n not in ('hestia_calendar.py','hestia_availability.py')]+['hestia_service.py','hestia_sources.py','hestia_jobs.py','hestia_watches.py']
    for mode, names in [('hestia',hestia), ('hermes-calendar',shared+['hermes_calendar.py']), ('hestia-plugin',package),
                        ('hestia-service',providers)]:
        dest=root/mode
        binary='pantheon-'+mode
        manifest=names if mode=='hestia-plugin' else [binary]+['pantheon_ops/'+n for n in names]
        for name in manifest:
            path=pathlib.Path('plugins/pantheon-hestia' if mode=='hestia-plugin' else 'bin')/name
            (source/path).parent.mkdir(exist_ok=True,parents=True)
            if (repo/path).exists(): shutil.copy2(repo/path,source/path)
        unitdir=None
        if mode=='hestia-service':
            unitdir=root/'service-units'
            unit='server/pantheon-hestia-service.service'
            if (repo/unit).exists():shutil.copy2(repo/unit,source/unit)
            install(mode,dest,code=2)
        install(mode,dest,unitdir)
        if unitdir:
            assert [p.name for p in unitdir.iterdir()]==['pantheon-hestia-service.service']
            run(dest/binary,root/'missing-config',code=1)
        assert sorted(str(p.relative_to(dest)) for p in dest.rglob('*') if p.is_file())==sorted(manifest)
        for name in manifest:
            assert stat.S_IMODE((dest/name).stat().st_mode)==(0o755 if name==binary else 0o644)
        marker=dest/manifest[0]; marker.write_text('existing')
        install(mode,dest,unitdir,code=2)
        assert marker.read_text()=='existing'
    assert not native_log.exists(), 'implicit activation/native command'
    assert not list(root.rglob('__pycache__')), 'unexpected runtime artifacts'
print('OK: passive server/laptop/plugin packaging; installed imports; no activation')
PY
