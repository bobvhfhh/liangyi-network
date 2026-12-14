#!/usr/bin/env bash
set -euo pipefail
project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$project_dir" <<'PY'
import hashlib
import json
import os
from pathlib import Path
import pty
import shutil
import subprocess
import sys
import tempfile
import time

project = Path(sys.argv[1])
image = 'sha256:' + '0123456789abcdef' * 4
passed = 0
base_env = dict(os.environ, GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null',
                GIT_TERMINAL_PROMPT='0')
for key in list(base_env):
    if key.startswith(('PANEL_', 'COMPOSE_', 'FIXTURE_', 'INSTALL_FIXTURE_')):
        del base_env[key]
base_env['PANEL_SKIP_WEB_UPDATER_SETUP'] = '1'

with tempfile.TemporaryDirectory(prefix='panel-installer-fixture-') as temporary:
    root = Path(temporary)
    template = root / 'template'
    template.mkdir()
    for name in ['scripts', 'deploy']:
        shutil.copytree(project / name, template / name)
    for name in ['Dockerfile', '.dockerignore', 'compose.yaml', 'compose.https.yaml']:
        shutil.copy2(project / name, template / name)
    (template / 'src').mkdir()
    (template / 'public').mkdir()
    (template / 'src/server.js').write_text('// disposable installation fixture\n')
    (template / 'public/index.html').write_text('<p>Fixture</p>\n')
    (template / 'package.json').write_text('{}\n')
    (template / '.gitignore').write_text('.env*\n.install.lock/\nartifacts/\n')
    for command in [
        ['git', 'init', '-q', '--template='],
        ['git', 'config', 'user.name', 'Installer fixture'],
        ['git', 'config', 'user.email', 'fixture@example.invalid'],
        ['git', 'add', '.'],
        ['git', 'commit', '-qm', 'Disposable installer source'],
    ]:
        subprocess.run(command, cwd=template, env=base_env, check=True,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=template,
                                       env=base_env, text=True).strip()
    commands = root / 'bin'
    commands.mkdir()
    helper = project / 'test/helpers/installer-command.py'
    for tool in ['docker', 'curl', 'sleep']:
        shutil.copy2(helper, commands / tool)
        (commands / tool).chmod(0o700)

    def fixture(name, daemon=None):
        directory = root / name
        shutil.copytree(template, directory)
        log = root / (name + '.jsonl')
        env = dict(base_env, PATH=str(commands) + os.pathsep + base_env['PATH'],
                   INSTALL_FIXTURE_ROOT=str(directory), INSTALL_FIXTURE_LOG=str(log),
                   INSTALL_FIXTURE_STATE=str(daemon or root / (name + '.daemon.json')),
                   FIXTURE_REVISION=revision)
        return directory, log, env

    def records(log):
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def daemon_state(target):
        path = Path(target[2]['INSTALL_FIXTURE_STATE'])
        return json.loads(path.read_text()) if path.exists() else {}

    def save_daemon_state(target, state):
        Path(target[2]['INSTALL_FIXTURE_STATE']).write_text(json.dumps(state) + '\n')

    def mutation(record):
        if record['tool'] != 'docker':
            return False
        args = record['args']
        return args[:1] == ['build'] or (args[:1] == ['compose'] and any(
            value in args for value in ['up', 'cp', 'exec', 'stop', 'restart', 'run']))

    def run(target, args=None, *, overrides=None, expected=0, tty_input=None, script='install.sh'):
        directory, log, env = target
        args = args or []
        env = dict(env, **(overrides or {}))
        command = ['/usr/bin/env', 'bash', str(directory / 'scripts' / script), *args]
        if tty_input is not None:
            master, slave = pty.openpty()
            process = subprocess.Popen(command, cwd=directory, env=env, stdin=slave,
                                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            os.close(slave)
            os.write(master, tty_input.encode())
            try:
                output, _ = process.communicate(timeout=30)
            finally:
                os.close(master)
            status = process.returncode
        else:
            result = subprocess.run(command, cwd=directory, env=env, input='',
                                    capture_output=True, text=True, timeout=30)
            output, status = result.stdout + result.stderr, result.returncode
        assert (status == 0) if expected == 0 else (status != 0), (args, status, output)
        if expected:
            assert '服务已就绪' not in output, output
        return output

    def clean_failure(name, args=None, overrides=None, saved_choice=False):
        target = fixture(name)
        output = run(target, args, overrides=overrides, expected=1)
        directory, log, _ = target
        assert saved_choice or not (directory / '.env.install').exists(), output
        assert not (directory / '.env.image').exists(), output
        assert not (directory / '.install.lock').exists(), output
        assert not any(map(mutation, records(log))), records(log)
        return target, output

    def ok(name):
        global passed
        passed += 1
        print(f'ok {passed} - {name}', flush=True)

    def saved_config(directory, mode='local', port='8443', domain='', allowed=''):
        values = {'PANEL_INSTALL_MODE': mode, 'PANEL_HTTPS_PORT': port,
                  'PANEL_DOMAIN': domain, 'PANEL_ALLOWED_CIDRS': allowed,
                  'PANEL_INSTALL_REVISION': revision}
        (directory / '.env.install').write_text(''.join(f'{key}={value}\n' for key, value in values.items()))
        (directory / '.env.image').write_text(f'PANEL_IMAGE={image}\n')

    print('TAP version 13', flush=True)
    target = fixture('help')
    assert '安装向导' in run(target, ['--help'])
    assert not records(target[1])
    ok('help has no Docker side effects')

    for name, version in [('old-v1', '1.29.2'), ('below-floor', '2.24.3'), ('bad-version', 'unknown')]:
        clean_failure(name, ['--local'], {'FIXTURE_COMPOSE_VERSION': version})
        ok(f'prerequisite rejects Compose {version}')
    clean_failure('missing-plugin', ['--local'], {'FIXTURE_COMPOSE_MISSING': 'true'})
    ok('missing Compose plugin stops before writes')
    clean_failure('daemon', ['--local'], {'FIXTURE_DAEMON_FAIL': 'true'})
    ok('unavailable Docker daemon stops before writes')

    for index, version in enumerate([
        '0.0.0', '20.10.24', '26.1.5+dfsg1', '27.5.1', '27.999.999',
        '28.0.0-rc.1', '28.1.0-beta.1', '29.0.0-dev', 'unknown', '',
        '028.0.0', '28.0', '28.0.0+', '28.0.0+..', '28.0.0\n29.0.0',
        '999999999999999999.0.0',
    ]):
        target, output = clean_failure('engine-version-' + str(index), ['--local'],
                                       {'FIXTURE_ENGINE_VERSION': version})
        state = daemon_state(target)
        assert all(not state.get(key) for key in ['containers', 'volumes', 'networks', 'images', 'events'])
        rows = records(target[1])
        assert any(row['args'] == ['version', '--format', '{{.Server.Version}}'] for row in rows)
        assert '28.0.0' in output
        ok('startup rejects an unsafe or unrecognized Engine version before resources ' + str(index + 1))

    target, output = clean_failure('engine-version-query-failed', ['--local'],
                                   {'FIXTURE_ENGINE_VERSION_FAIL': 'true'})
    assert all(not daemon_state(target).get(key) for key in ['containers', 'volumes', 'networks', 'images', 'events'])
    assert '服务端版本' in output
    ok('failed Engine server version query stops before configuration or resource creation')

    for index, version in enumerate(['28.0.0', '28.0.1', '28.10.2+vendor.1', '29.0.0', '30.1.0+dfsg1']):
        target = fixture('stable-engine-' + str(index))
        output = run(target, ['--local'], overrides={'FIXTURE_ENGINE_VERSION': version})
        assert '服务已就绪' in output
        assert any(row['args'] == ['version', '--format', '{{.Server.Version}}'] for row in records(target[1]))
        assert not any('{{.Client.Version}}' in row['args'] for row in records(target[1]))
        ok('supported stable Engine runs the complete installation ' + version)

    for mode in ['local', 'public']:
        for action in ['start', 'restart', 'apply']:
            for case, overrides in [
                ('old', {'FIXTURE_ENGINE_VERSION': '27.5.1'}),
                ('unknown', {'FIXTURE_ENGINE_VERSION': 'unknown'}),
                ('prerelease', {'FIXTURE_ENGINE_VERSION': '29.0.0-rc.1'}),
                ('unavailable', {'FIXTURE_ENGINE_VERSION_FAIL': 'true'}),
            ]:
                target = fixture('manage-engine-' + mode + '-' + action + '-' + case)
                saved_config(target[0], mode=mode,
                             domain='panel.example.com' if mode == 'public' else '',
                             allowed='203.0.113.7' if mode == 'public' else '')
                before_config = (target[0] / '.env.install').read_bytes()
                before_pin = (target[0] / '.env.image').read_bytes()
                run(target, [action], script='panel.sh', overrides=overrides, expected=1)
                assert (target[0] / '.env.install').read_bytes() == before_config
                assert (target[0] / '.env.image').read_bytes() == before_pin
                assert all(not daemon_state(target).get(key) for key in ['containers', 'volumes', 'networks', 'images', 'events'])
                assert not any(map(mutation, records(target[1])))
                ok(f'{mode} {action} rejects {case} Engine before creating or changing resources')

    for case, overrides in [
        ('old', {'FIXTURE_ENGINE_VERSION': '26.1.5+dfsg1'}),
        ('unknown', {'FIXTURE_ENGINE_VERSION': 'unknown'}),
        ('prerelease', {'FIXTURE_ENGINE_VERSION': '29.0.0-rc.1'}),
        ('unavailable', {'FIXTURE_ENGINE_VERSION_FAIL': 'true'}),
    ]:
        target = fixture('recover-engine-' + case)
        run(target, ['--local'])
        target[1].unlink()
        for action in ['status', 'logs', 'token', 'ca', 'stop']:
            run(target, [action], script='panel.sh', overrides=overrides)
        rows = records(target[1])
        assert not any(row['args'][:1] == ['version'] for row in rows)
        assert not any(row['args'][:1] == ['build'] or 'up' in row['args'] or 'restart' in row['args'] for row in rows)
        assert all(not resource['State']['Running'] for resource in daemon_state(target)['containers'].values())
        ok(f'{case} Engine retains status, logs, token, CA export and stop recovery')

    target = fixture('engine-blocks-resume')
    run(target, ['--local'])
    before = json.dumps(daemon_state(target), sort_keys=True)
    target[1].unlink()
    run(target, overrides={'FIXTURE_ENGINE_VERSION': '26.1.5+dfsg1'}, expected=1)
    assert json.dumps(daemon_state(target), sort_keys=True) == before
    assert not any(map(mutation, records(target[1])))
    ok('unsafe Engine blocks resumed installation while preserving the existing deployment')

    target, _ = clean_failure('engine-blocks-public',
                              ['--public', '--domain', 'panel.example.com', '--allow', '203.0.113.7'],
                              {'FIXTURE_ENGINE_VERSION': '26.1.5+dfsg1'})
    assert all(not daemon_state(target).get(key) for key in ['containers', 'volumes', 'networks', 'images', 'events'])
    ok('unsafe Engine blocks public installation before configuration or resource creation')

    for tool in ['docker', 'git', 'curl']:
        target = fixture('missing-' + tool)
        restricted = root / ('path-without-' + tool)
        restricted.mkdir()
        for name in ['git', 'docker', 'curl', 'dirname', 'python3', 'bash', 'sha256sum']:
            if name == tool:
                continue
            source = (commands / name) if (commands / name).exists() else Path(shutil.which(name))
            (restricted / name).symlink_to(source)
        output = run(target, ['--local'], overrides={'PATH': str(restricted)}, expected=1)
        assert tool in output or 'Docker' in output, output
        assert not (target[0] / '.env.install').exists()
        assert not any(map(mutation, records(target[1])))
        ok(f'missing {tool} receives a prerequisite error')

    clean_failure('non-tty')
    ok('non-interactive use requires an explicit mode')
    for index, args in enumerate([['--local', '--public'], ['--unknown'], ['--port'], ['--local', '--domain', 'panel.example.com']]):
        clean_failure('bad-options-' + str(index), args)
        ok('reject invalid command options ' + str(index + 1))

    for index, domain in enumerate([
        'https://panel.example.com', 'panel.example.com/path', '*.example.com',
        'panel..example.com', '-bad.example.com', 'panel.example.com.',
        'panel.123', 'panel.${HOME}', 'panel.example.com\nPANEL_HTTPS_PORT=9443',
    ]):
        clean_failure('bad-domain-' + str(index), ['--public', '--domain', domain, '--allow', '203.0.113.7'])
        ok('reject unsafe or invalid domain ' + str(index + 1))

    for index, allowed in enumerate([
        '', '0.0.0.0/0', '::/0', '256.1.1.1', '1.2.3.4/33', '2001:db8::/129',
        '::1::2', '192.168.01.1', '${HOME}', '1.2.3.4\nPANEL_DOMAIN=evil.example',
        '1.2.3.4/24/3', '2001:db8:00000::1',
    ]):
        clean_failure('bad-allow-' + str(index), ['--public', '--domain', 'panel.example.com', '--allow', allowed])
        ok('reject unsafe or invalid allowlist ' + str(index + 1))
    for index, port in enumerate(['80', '0', '65536', '08443', '8443\nPANEL_DOMAIN=evil.example']):
        clean_failure('bad-port-' + str(index), ['--local', '--port', port])
        ok('reject invalid local port ' + str(index + 1))

    target = fixture('manual-image')
    (target[0] / '.env.image').write_text('previous manual image\n')
    run(target, ['--local'], expected=1)
    assert (target[0] / '.env.image').read_text() == 'previous manual image\n'
    assert not (target[0] / '.env.install').exists()
    assert not any(map(mutation, records(target[1])))
    ok('existing manual deployment is preserved')
    for kind in ['CONTAINER', 'VOLUME', 'NETWORK']:
        clean_failure('existing-' + kind.lower(), ['--local'], {'FIXTURE_EXISTING_' + kind: 'true'}, saved_choice=True)
        ok('existing project ' + kind.lower() + ' blocks a new installation')

    for kind, logical in [('volume', 'panel-data'), ('network', 'default')]:
        target = fixture('unlabelled-fixed-name-' + kind)
        identifier = 'cloudflare-panel-hardened_' + logical
        resource = {'Name': identifier, 'Id': identifier, 'Labels': {}}
        save_daemon_state(target, {'containers': {}, 'volumes': {identifier: resource} if kind == 'volume' else {},
                                   'networks': {identifier: resource} if kind == 'network' else {},
                                   'images': {}, 'events': []})
        before = json.dumps(daemon_state(target), sort_keys=True)
        run(target, ['--local'], expected=1)
        assert json.dumps(daemon_state(target), sort_keys=True) == before
        assert not any(row['args'][:1] == ['build'] or 'up' in row['args'] for row in records(target[1]))
        ok('unlabelled fixed-name ' + kind + ' blocks installation without mutation')
    target = fixture('lock')
    (target[0] / '.install.lock').mkdir()
    run(target, ['--local'], expected=1)
    assert (target[0] / '.install.lock').exists()
    assert not (target[0] / '.env.install').exists()
    ok('concurrent-install lock is retained')

    for name in ['compose.yaml', 'deploy/Caddyfile.local', 'scripts/panel.sh', 'src/server.js']:
        target = fixture('dirty-' + name.replace('/', '-'))
        with (target[0] / name).open('a') as output:
            output.write('\n# unreviewed change\n')
        run(target, ['--local'], expected=1)
        assert not (target[0] / '.env.install').exists()
        assert not any(map(mutation, records(target[1])))
        ok('uncommitted installation input is rejected: ' + name)

    target = fixture('local-success')
    output = run(target, ['--local', '--port', '9443'])
    directory, log, _ = target
    assert 'https://localhost:9443' in output and 'fixture-once-only-token' in output
    assert 'ssh -N -L 9443:127.0.0.1:9443' in output
    assert (directory / 'artifacts/panel-local-ca.crt').read_text() == 'fixture public CA\n'
    assert (directory / '.env.install').stat().st_mode & 0o777 == 0o600
    assert not (directory / '.install.lock').exists()
    assert sum(row['args'][:1] == ['build'] for row in records(log)) == 1
    assert any('--cacert' in row['args'] and row['tool'] == 'curl' for row in records(log))
    ok('local install builds once, exports the CA and prints exact connection guidance')
    log.unlink()
    run(target)
    assert not any(row['args'][:1] == ['build'] for row in records(log))
    ok('same-source rerun reuses the saved configuration and image')
    log.unlink()
    before = (directory / '.env.install').read_bytes()
    run(target, ['--public', '--domain', 'other.example.com', '--allow', '203.0.113.7'], expected=1)
    assert (directory / '.env.install').read_bytes() == before
    assert not any(map(mutation, records(log)))
    ok('rerun with new mode options preserves saved configuration')

    target = fixture('public-success')
    output = run(target, ['--public', '--domain', 'panel.example.com', '--allow', '203.0.113.7/32 2001:db8::1/128'])
    assert 'https://panel.example.com' in output
    assert not (target[0] / 'artifacts/panel-local-ca.crt').exists()
    row = next(row for row in records(target[1]) if row['tool'] == 'docker' and 'up' in row['args'])
    assert str(target[0] / 'compose.https.yaml') in row['args']
    assert row['env']['PANEL_ALLOWED_CIDRS'] == '203.0.113.7/32 2001:db8::1/128'
    ok('public install persists both address families and uses the HTTPS override')

    target = fixture('interactive-local')
    assert 'https://localhost:8443' in run(target, tty_input='2\n')
    ok('interactive local choice runs the complete wizard')
    target = fixture('interactive-public')
    assert 'https://panel.example.com' in run(target, tty_input='1\npanel.example.com\n203.0.113.7\n')
    ok('interactive public choice saves entered domain and allowlist')

    for name, variable in [('build', 'FIXTURE_BUILD_FAIL'), ('config', 'FIXTURE_CONFIG_FAIL'),
                           ('start', 'FIXTURE_START_FAIL'), ('TLS', 'FIXTURE_CURL_FAIL'),
                           ('CA', 'FIXTURE_CA_FAIL'), ('CA-readiness', 'FIXTURE_CA_READINESS_FAIL'),
                           ('token', 'FIXTURE_TOKEN_FAIL')]:
        target = fixture('fail-' + name.lower())
        run(target, ['--local'], overrides={variable: 'true'}, expected=1)
        assert (target[0] / '.env.install').exists()
        assert not (target[0] / '.install.lock').exists()
        if name == 'build':
            assert not (target[0] / '.env.image').exists()
        output = run(target)
        assert '服务已就绪' in output
        ok(name + ' failure retains recoverable state and rerun succeeds')

    target = fixture('bad-label')
    run(target, ['--local'], overrides={'FIXTURE_IMAGE_REVISION': 'f' * 40}, expected=1)
    assert not any('up' in row['args'] for row in records(target[1]))
    ok('image revision mismatch prevents service startup')

    target = fixture('public-TLS-failure')
    run(target, ['--public', '--domain', 'panel.example.com', '--allow', '203.0.113.7'],
        overrides={'FIXTURE_CURL_FAIL': 'true'}, expected=1)
    ok('public certificate verification failure prevents success output')

    for status in ['403', '500', '502', '404']:
        target = fixture('public-http-' + status)
        output = run(target, ['--public', '--domain', 'panel.example.com', '--allow', '203.0.113.7'],
                     overrides={'FIXTURE_HTTP_STATUS': status}, expected=0 if status == '403' else 1)
        if status == '403':
            assert '服务已就绪' in output
        ok('public HTTPS response ' + status + (' accepts the allowlist denial' if status == '403' else ' prevents success output'))

    target = fixture('local-http-403')
    run(target, ['--local'], overrides={'FIXTURE_HTTP_STATUS': '403'}, expected=1)
    ok('local HTTPS response must indicate a working session endpoint')

    for name, mode, domain, allowed in [('local', 'local', '', ''), ('public', 'public', 'panel.example.com', '203.0.113.7')]:
        for action in ['start', 'stop', 'restart', 'status', 'logs', 'token']:
            target = fixture('manage-' + name + '-' + action)
            args = ['--local', '--port', '9443'] if mode == 'local' else ['--public', '--domain', domain, '--allow', allowed, '--port', '9443']
            run(target, args)
            target[1].unlink()
            run(target, [action], script='panel.sh', overrides={
                'PANEL_IMAGE': 'attacker.example/image:latest', 'PANEL_DOMAIN': 'evil.example.com',
                'PANEL_HTTPS_PORT': '10443', 'PANEL_ALLOWED_CIDRS': '0.0.0.0/0',
                'COMPOSE_FILE': 'evil.yaml', 'COMPOSE_PROJECT_NAME': 'evil', 'COMPOSE_PROFILES': 'evil',
                'COMPOSE_ENV_FILES': 'evil.env',
                'PANEL_INSTALL_OWNER': 'f' * 64,
            })
            commands_seen = [row for row in records(target[1]) if row['args'][:1] == ['compose'] and '--project-directory' in row['args']]
            assert commands_seen or action in ['status', 'logs', 'stop'], records(target[1])
            expected_owner = hashlib.sha256(str(target[0].resolve()).encode()).hexdigest()
            assert daemon_state(target)['volumes']['cloudflare-panel-hardened_installer-owner']['Labels']['io.baize.network.install-owner'] == expected_owner
            if action in ['status', 'logs', 'stop']:
                assert not commands_seen, commands_seen
                rows = records(target[1])
                assert any(row['tool'] == 'docker' and row['args'][:1] == ['ps'] and
                           'label=com.docker.compose.project=cloudflare-panel-hardened' in row['args'] for row in rows)
                assert any(row['tool'] == 'docker' and row['args'][:1] == ['inspect'] and
                           any('io.baize.network.install-owner' in part for part in row['args']) for row in rows)
                if action == 'logs':
                    assert {row['args'][-1] for row in rows if row['tool'] == 'docker' and row['args'][:1] == ['logs']} == {'fixture-panel', 'fixture-proxy'}
                if action == 'stop':
                    assert {row['args'][-1] for row in rows if row['tool'] == 'docker' and row['args'][:1] == ['stop']} == {'fixture-panel', 'fixture-proxy'}
            for row in commands_seen:
                assert row['env']['PANEL_IMAGE'] == image
                assert row['env']['PANEL_HTTPS_PORT'] == '9443'
                assert row['env']['PANEL_DOMAIN'] == domain
                assert row['env']['PANEL_ALLOWED_CIDRS'] == allowed
                assert row['env']['COMPOSE_FILE'] is None
                assert row['env']['COMPOSE_PROJECT_NAME'] is None
                assert row['env']['COMPOSE_PROFILES'] is None
                assert row['env']['COMPOSE_ENV_FILES'] is None
                assert (str(target[0] / 'compose.https.yaml') in row['args']) == (mode == 'public')
            for row in records(target[1]):
                assert 'evil.yaml' not in row['args'] and 'evil.env' not in row['args'], row
                assert 'attacker.example/image:latest' not in row['args'], row
            ok(f'{name} management {action} selects the installed resources and ignores ambient overrides')

    for index, change in enumerate([
        lambda s: s + 'PANEL_DOMAIN=evil.example.com\n',
        lambda s: s + 'UNKNOWN=$(touch fixture-injected)\n',
        lambda s: s.replace('PANEL_HTTPS_PORT=8443', 'PANEL_HTTPS_PORT=0'),
        lambda s: s.replace('PANEL_INSTALL_MODE=local', 'PANEL_INSTALL_MODE=other'),
        lambda s: s.replace('PANEL_DOMAIN=', 'PANEL_DOMAIN=evil.example.com'),
    ]):
        target = fixture('bad-config-' + str(index))
        saved_config(target[0])
        path = target[0] / '.env.install'
        path.write_text(change(path.read_text()))
        run(target, ['start'], expected=1, script='panel.sh')
        assert not any(map(mutation, records(target[1])))
        assert not (target[0] / 'fixture-injected').exists()
        ok('invalid saved configuration is rejected before startup ' + str(index + 1))

    for name in ['.env.image', '.env.install']:
        target = fixture('symlink-' + name.replace('.', ''))
        saved_config(target[0])
        destination = root / (name.replace('.', '') + '-outside')
        (target[0] / name).rename(destination)
        (target[0] / name).symlink_to(destination)
        run(target, ['start'], expected=1, script='panel.sh')
        assert not any(map(mutation, records(target[1])))
        ok('saved configuration symlink is rejected: ' + name)

    for name in ['artifacts', 'artifacts/panel-local-ca.crt']:
        target = fixture('artifact-link-' + name.replace('/', '-'))
        destination = root / (name.replace('/', '-') + '-outside')
        if name == 'artifacts':
            destination.mkdir()
        else:
            destination.write_text('preserved external file\n')
            (target[0] / 'artifacts').mkdir()
        (target[0] / name).symlink_to(destination)
        run(target, ['--local'], expected=1)
        if destination.is_file():
            assert destination.read_text() == 'preserved external file\n'
        else:
            assert not list(destination.iterdir())
        ok('CA export rejects an artifact symlink: ' + name)

    target = fixture('image-config-injection')
    saved_config(target[0])
    (target[0] / '.env.image').write_text('PANEL_IMAGE=$(touch fixture-injected)\n')
    run(target, ['start'], expected=1, script='panel.sh')
    assert not (target[0] / 'fixture-injected').exists()
    assert not any(map(mutation, records(target[1])))
    ok('image configuration is parsed without shell evaluation')

    for kind in ['CONTAINER', 'VOLUME', 'NETWORK']:
        target = fixture('resume-foreign-' + kind.lower())
        run(target, ['--local'], overrides={'FIXTURE_BUILD_FAIL': 'true'}, expected=1)
        before = (target[0] / '.env.install').read_bytes()
        target[1].unlink()
        run(target, overrides={'FIXTURE_EXISTING_' + kind: 'true'}, expected=1)
        assert (target[0] / '.env.install').read_bytes() == before
        assert not any(row['args'][:1] == ['build'] or 'up' in row['args'] for row in records(target[1]))
        ok('resumed install rejects a foreign project ' + kind.lower() + ' before build or coordination')

    shared = root / 'concurrent.daemon.json'
    first = fixture('concurrent-first', shared)
    second = fixture('concurrent-second', shared)
    entered, release = root / 'first-build-entered', root / 'first-build-release'
    first_env = dict(first[2], FIXTURE_BUILD_ENTERED=str(entered), FIXTURE_BUILD_RELEASE=str(release))
    process = subprocess.Popen(['bash', str(first[0] / 'scripts/install.sh'), '--local'],
                               cwd=first[0], env=first_env, stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        deadline = time.monotonic() + 15
        while not entered.exists():
            if process.poll() is not None:
                raise AssertionError(process.communicate()[0])
            assert time.monotonic() < deadline, 'first installer did not enter the build barrier'
            time.sleep(0.01)
        run(second, ['--local'], expected=1)
        assert not any(row['args'][:1] == ['build'] or 'up' in row['args'] for row in records(second[1]))
    finally:
        release.write_text('yes')
        output, _ = process.communicate(timeout=30)
    assert process.returncode == 0, output
    assert '服务已就绪' in output
    assert {event['root'] for event in daemon_state(first)['events'] if event['operation'] == 'up'} == {str(first[0])}
    assert not (first[0] / '.install.lock').exists() and not (second[0] / '.install.lock').exists()
    ok('atomic daemon ownership lets only one fresh checkout coordinate the fixed project')

    shared = root / 'failed-first.daemon.json'
    first = fixture('failed-first', shared)
    second = fixture('failed-first-other-checkout', shared)
    run(first, ['--local'], overrides={'FIXTURE_BUILD_FAIL': 'true'}, expected=1)
    run(second, ['--local'], expected=1)
    assert not any(row['args'][:1] == ['build'] or 'up' in row['args'] for row in records(second[1]))
    assert '服务已就绪' in run(first)
    ok('failed initial build retains daemon ownership for its original checkout to resume')

    for damage in ['missing-image-pin', 'invalid-image-pin', 'missing-install-config', 'invalid-allowlist', 'invalid-revision']:
        target = fixture('recovery-' + damage)
        run(target, ['--public', '--domain', 'panel.example.com', '--allow', '203.0.113.7'])
        directory = target[0]
        if damage == 'missing-image-pin':
            (directory / '.env.image').unlink()
        elif damage == 'invalid-image-pin':
            (directory / '.env.image').write_text('PANEL_IMAGE=$(touch fixture-injected)\n')
        elif damage == 'missing-install-config':
            (directory / '.env.install').unlink()
        else:
            path = directory / '.env.install'
            text = path.read_text()
            path.write_text(text.replace('203.0.113.7', '203.0.113.999') if damage == 'invalid-allowlist' else text.replace(revision, 'damaged'))
        target[1].unlink()
        for action in ['status', 'logs', 'stop']:
            run(target, [action], script='panel.sh')
        state = daemon_state(target)
        assert state['containers'] and all(not resource['State']['Running'] for resource in state['containers'].values())
        assert not (directory / 'fixture-injected').exists()
        assert not any(row['args'][:1] == ['build'] or 'up' in row['args'] for row in records(target[1]))
        ok('status/logs/stop remain usable with ' + damage)

    target = fixture('stop-already-stopped')
    run(target, ['--local'])
    run(target, ['stop'], script='panel.sh')
    run(target, ['stop'], script='panel.sh')
    assert all(not resource['State']['Running'] for resource in daemon_state(target)['containers'].values())
    ok('stopping an already-stopped deployment succeeds without changing its resources')

    for action in ['status', 'logs', 'stop']:
        target = fixture('diagnostic-foreign-' + action)
        run(target, ['--local'])
        state = daemon_state(target)
        state['containers']['fixture-proxy']['Config']['Labels']['io.baize.network.install-owner'] = 'f' * 64
        save_daemon_state(target, state)
        (target[0] / '.env.install').unlink()
        target[1].unlink()
        run(target, [action], script='panel.sh', expected=1)
        assert not any(row['args'][:1] in [['logs'], ['stop'], ['build']] or 'up' in row['args'] for row in records(target[1]))
        assert all(resource['State']['Running'] for resource in daemon_state(target)['containers'].values())
        ok('diagnostic ' + action + ' validates every container owner before operating')

    for kind, logical in [('volume', 'panel-data'), ('network', 'default')]:
        target = fixture('ambiguous-orphan-' + kind)
        owner = hashlib.sha256(str(target[0].resolve()).encode()).hexdigest()
        identifier = 'cloudflare-panel-hardened_' + logical
        state = {'containers': {}, 'volumes': {}, 'networks': {}, 'images': {}, 'events': []}
        state['volumes']['cloudflare-panel-hardened_installer-owner'] = {
            'Name': 'cloudflare-panel-hardened_installer-owner',
            'Labels': {'io.baize.network.install-owner': owner},
        }
        state[kind + 's'][identifier] = {
            'Name': identifier, 'Id': identifier,
            'Labels': {'com.docker.compose.project': 'cloudflare-panel-hardened',
                       'com.docker.compose.' + kind: logical},
        }
        save_daemon_state(target, state)
        run(target, ['--local'], expected=1)
        assert not any(row['args'][:1] == ['build'] or 'up' in row['args'] for row in records(target[1]))
        assert 'io.baize.network.install-owner' not in daemon_state(target)[kind + 's'][identifier]['Labels']
        ok('ownerless orphan ' + kind + ' requires a container proving the installation directory')

    target = fixture('legacy-same-directory')
    saved_config(target[0])
    before_config = (target[0] / '.env.install').read_bytes()
    before_pin = (target[0] / '.env.image').read_bytes()
    common = {'com.docker.compose.project': 'cloudflare-panel-hardened'}
    state = {'containers': {}, 'volumes': {}, 'networks': {}, 'images': {}, 'events': []}
    for service in ['panel', 'proxy']:
        identifier = 'fixture-' + service
        volume_names = ['panel-data', 'panel-key'] if service == 'panel' else ['proxy-data', 'proxy-config']
        state['containers'][identifier] = {
            'Id': identifier, 'ID': identifier, 'Name': identifier,
            'Config': {'Labels': dict(common, **{'com.docker.compose.service': service,
                                                 'com.docker.compose.project.working_dir': str(target[0].resolve())})},
            'State': {'Status': 'running', 'Running': True},
            'Mounts': [{'Type': 'volume', 'Name': 'cloudflare-panel-hardened_' + name} for name in volume_names],
            'NetworkSettings': {'Networks': {'cloudflare-panel-hardened_default': {'NetworkID': 'fixture-network'}}},
        }
    for logical in ['panel-data', 'panel-key', 'proxy-data', 'proxy-config']:
        identifier = 'cloudflare-panel-hardened_' + logical
        state['volumes'][identifier] = {'Name': identifier, 'Labels': dict(common, **{'com.docker.compose.volume': logical})}
    identifier = 'cloudflare-panel-hardened_default'
    state['networks'][identifier] = {'Name': identifier, 'Id': 'fixture-network',
                                    'Labels': dict(common, **{'com.docker.compose.network': 'default'})}
    save_daemon_state(target, state)
    run(target, ['start'], script='panel.sh')
    after = daemon_state(target)
    assert after['volumes']['cloudflare-panel-hardened_installer-owner']['Labels']['io.baize.network.install-owner'] == hashlib.sha256(str(target[0].resolve()).encode()).hexdigest()
    assert all(resource['Config']['Labels'].get('io.baize.network.install-owner') for resource in after['containers'].values())
    assert all('io.baize.network.install-owner' not in after['volumes']['cloudflare-panel-hardened_' + logical]['Labels']
               for logical in ['panel-data', 'panel-key', 'proxy-data', 'proxy-config'])
    assert 'io.baize.network.install-owner' not in after['networks'][identifier]['Labels']
    assert (target[0] / '.env.install').read_bytes() == before_config
    assert (target[0] / '.env.image').read_bytes() == before_pin
    assert any('up' in row['args'] and '--force-recreate' in row['args'] for row in records(target[1]))
    assert 'fixture application log' in run(target, ['logs'], script='panel.sh')
    run(target, ['start'], script='panel.sh')
    ok('same-directory .9 adoption recreates containers while preserving legacy volume labels and configuration')

    for kind, logical in [('volume', 'panel-data'), ('network', 'default')]:
        target = fixture('unreferenced-ownerless-' + kind)
        run(target, ['--local'])
        state = daemon_state(target)
        identifier = 'cloudflare-panel-hardened_' + logical
        del state[kind + 's'][identifier]['Labels']['io.baize.network.install-owner']
        for resource in state['containers'].values():
            if kind == 'volume':
                resource['Mounts'] = [mount for mount in resource['Mounts'] if mount['Name'] != identifier]
            else:
                resource['NetworkSettings']['Networks'] = {}
        save_daemon_state(target, state)
        target[1].unlink()
        run(target, expected=1)
        assert not any(row['args'][:1] == ['build'] or 'up' in row['args'] for row in records(target[1]))
        ok('same-directory containers cannot adopt an unrelated ownerless ' + kind)

    for foreign in [False, True]:
        target = fixture('pruned-marker-' + ('foreign' if foreign else 'owned'))
        run(target, ['--local'])
        state = daemon_state(target)
        del state['volumes']['cloudflare-panel-hardened_installer-owner']
        if foreign:
            state['containers']['fixture-panel']['Config']['Labels']['io.baize.network.install-owner'] = 'f' * 64
        save_daemon_state(target, state)
        target[1].unlink()
        run(target, expected=1 if foreign else 0)
        if foreign:
            assert not any(row['args'][:1] == ['build'] or 'up' in row['args'] for row in records(target[1]))
        else:
            assert 'cloudflare-panel-hardened_installer-owner' in daemon_state(target)['volumes']
        ok('pruned marker ' + ('rejects foreign resource ownership' if foreign else 'recovers from matching resource ownership'))

    target = fixture('missing-runtime-image')
    run(target, ['--local'])
    state = daemon_state(target)
    state['images'] = {}
    save_daemon_state(target, state)
    target[1].unlink()
    output = run(target, overrides={'FIXTURE_MISSING_IMAGE': 'true'})
    assert '服务已就绪' in output, output
    assert sum(row['args'][:1] == ['build'] for row in records(target[1])) == 1
    assert image in daemon_state(target)['images']
    ok('missing local image rebuilds through the explicit installer recovery option')

    target = fixture('missing-image-build-failure')
    run(target, ['--local'])
    state = daemon_state(target)
    state['images'] = {}
    save_daemon_state(target, state)
    before = (target[0] / '.env.image').read_bytes()
    target[1].unlink()
    run(target, overrides={'FIXTURE_MISSING_IMAGE': 'true', 'FIXTURE_BUILD_FAIL': 'true'}, expected=1)
    assert (target[0] / '.env.image').read_bytes() == before
    assert not any('up' in row['args'] for row in records(target[1]))
    ok('failed missing-image recovery preserves the previous image pin and running deployment')

    for mode in ['local', 'public']:
        target = fixture('apply-proxy-' + mode)
        args = ['--local'] if mode == 'local' else ['--public', '--domain', 'panel.example.com', '--allow', '203.0.113.7']
        run(target, args)
        before = daemon_state(target)['proxy_config']
        path = target[0] / 'deploy' / ('Caddyfile.local' if mode == 'local' else 'Caddyfile.https')
        path.write_text(path.read_text() + '\n# apply changed proxy settings\n')
        target[1].unlink()
        run(target, ['apply'], script='panel.sh')
        assert daemon_state(target)['proxy_config'] != before
        assert any(row['tool'] == 'docker' and 'up' in row['args'] and '--force-recreate' in row['args'] and row['args'][-1] == 'proxy' for row in records(target[1]))
        assert any(row['tool'] == 'docker' and 'up' in row['args'] and '--wait' in row['args'] for row in records(target[1]))
        ok(mode + ' apply recreates the proxy and waits after Caddyfile-only changes')

    for mode, status, tls_failure, success in [
        ('public', '403', False, True), ('public', '500', False, False),
        ('public', '200', True, False), ('local', '403', False, False),
        ('local', '200', True, False),
    ]:
        name = 'apply-probe-' + mode + '-' + status + ('-TLS' if tls_failure else '')
        target = fixture(name)
        args = ['--local'] if mode == 'local' else ['--public', '--domain', 'panel.example.com', '--allow', '203.0.113.7']
        run(target, args)
        output = run(target, ['apply'], script='panel.sh', expected=0 if success else 1,
                     overrides={'FIXTURE_HTTP_STATUS': status, 'FIXTURE_CURL_FAIL': 'true' if tls_failure else 'false'})
        assert ('代理配置已应用' in output) == success, output
        ok(name + (' accepts the allowlist denial' if success else ' reports a failed HTTPS acceptance check'))

    for action in ['install', 'apply']:
        for case, sequence, expected, probes, status in [
            ('TLS-startup-recovers', '35,0', 0, 2, '200'),
            ('TLS-startup-exhausted', '35', 1, 30, '200'),
            ('invalid-certificate', '60,0', 1, 1, '200'),
            ('HTTP-error', '0', 1, 1, '500'),
            ('HTTP-redirect', '0', 1, 1, '302'),
        ]:
            target = fixture(f'local-{action}-{case}')
            if action == 'apply':
                run(target, ['--local'])
                target[1].unlink()
            output = run(target, ['--local'] if action == 'install' else ['apply'],
                         script='install.sh' if action == 'install' else 'panel.sh', expected=expected,
                         overrides={'FIXTURE_CURL_SEQUENCE': sequence, 'FIXTURE_HTTP_STATUS': status})
            curl_rows = [row for row in records(target[1]) if row['tool'] == 'curl']
            assert len(curl_rows) == probes, (case, len(curl_rows), output)
            for row in curl_rows:
                assert '--insecure' not in row['args'] and '-k' not in row['args']
                assert '--location' not in row['args'] and '-L' not in row['args']
                assert 0 < int(row['args'][row['args'].index('--max-time') + 1]) <= 5
                assert '--cacert' in row['args'] and '--resolve' not in row['args']
            if case.startswith('HTTP-'):
                assert status in output, output
            ok(f'local {action} {case}: {probes} verified HTTPS probe(s)')

    print(f'1..{passed}\n# {passed} installer regression scenarios passed', flush=True)
PY
