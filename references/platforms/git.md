# Git install branch: read only when this task needs Git and no usable version exists

First run `git --version`; when a compatible version exists, reuse it, and do not force an upgrade for this task.
Install on the machine that actually runs Git; do not copy tool binaries into the skill or repo.
The install steps below are conditional; run them only when the current task needs the tool and it is missing.

## Windows / PowerShell

Prerequisites: WinGet is available, and the current account can install apps as the system requires.

```powershell
winget --version
winget install --id Git.Git -e --source winget
```

After installing, open a new terminal window, then run `git --version`.
Without WinGet, pick the installer for your architecture from Git's official Windows install page (`https://git-scm.com/install/windows`).
The WinGet package listed on that page is not maintained by the Git for Windows project.
Do not set up a whole other package manager just to install one tool.

## Linux / shell

First read the distribution, then choose the one applicable command branch.

```sh
cat /etc/os-release
uname -m
```

Debian / Ubuntu:

```sh
sudo apt-get update
sudo apt-get install -y git
```

Fedora / distributions using dnf:

```sh
sudo dnf install git
```

Other distributions: complete the commands from Git's official Linux install page (`https://git-scm.com/install/linux`).
After installing, run `git --version`.
Without sudo or with restricted network, prepare user-space tools per how that machine is managed, or ask for the necessary help; do not claim the install is done.

## Boundaries after install

Git running only proves the local tool works.
Then verify remote, authentication, repo access, and the needed operations per the target repo's runbook.
PR and CI connection for GitHub and Gitee are handled by their own branches.
