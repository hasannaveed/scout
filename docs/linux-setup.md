# Linux isolation setup

The runner uses Bubblewrap to give each Codex process a private filesystem namespace. Chromium installation alone is not sufficient. Diagnose setup before spending model calls:

```sh
npm run cli -- doctor --project fixture/project.json
```

Doctor now checks the installed Codex version and runs the same isolated bundled-catalog command as a task, using dummy credentials. It does not read your login or submit a model turn.

## Ubuntu AppArmor namespace denial

On this Ubuntu 24.04 system, the kernel audit log confirmed that AppArmor's `unprivileged_userns` profile denied Bubblewrap's access to `uid_map`. The visible subprocess error was `bwrap: setting up uid map: Permission denied`.

A proposed profile is in [config/apparmor/interface-task-bwrap](../config/apparmor/interface-task-bwrap). It grants namespace access to `/usr/bin/bwrap` using Ubuntu's unconfined application-profile pattern. It is not a filesystem confinement policy; Bubblewrap continues to enforce the runner's explicit runtime mounts. This permission applies to other invocations of that binary too, not only this project. Review and approve this system-security change before installing it.

After administrator approval, from the repository root:

```sh
sudo install -o root -g root -m 0644 config/apparmor/interface-task-bwrap /etc/apparmor.d/interface-task-bwrap
sudo apparmor_parser -r /etc/apparmor.d/interface-task-bwrap
npm run cli -- doctor --project fixture/project.json
```

Do not overwrite an existing local profile without reviewing it. This does not require disabling AppArmor or changing the global user-namespace sysctl. Roll back this specific permission by unloading and removing this profile:

```sh
sudo apparmor_parser -R /etc/apparmor.d/interface-task-bwrap
sudo rm /etc/apparmor.d/interface-task-bwrap
```

Reference: [Ubuntu AppArmor documentation](https://documentation.ubuntu.com/security/security-features/privilege-restriction/apparmor/#apparmor-unprivileged-user-namespace-restrictions).

## Codex compatibility

The accepted versions are **0.153.4, 0.154.0, 0.156.1, 0.160.0, and 0.164.0**. Version 0.164.0 passed all eight installed-runtime offline isolation checks and the full 88-test suite before being enabled for the AIM integration. Version 0.156.1 passed the installed-runtime offline isolation test during repository-analysis development. Version 0.154.0 passed the offline isolation tests after the Ubuntu profile was installed. To check the installed version's isolation:

```sh
node --test tests/codex.test.ts
```

That test must prove that the model receives no tools, source files, or automatic skill instructions before the accepted-version list is updated. Passing namespace checks alone is insufficient. No unrestricted fallback or global Codex downgrade is performed by the runner.

The integration test closes its mock server even when namespace preparation fails, and transport failure tests have bounded execution. A failed isolation check should now fail promptly rather than leaving the full test suite hanging.
