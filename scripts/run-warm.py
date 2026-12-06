import os
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent

if os.name == "nt":
    command = [
        "powershell.exe",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        str(root / "scripts" / "warm.ps1"),
    ]
else:
    command = [str(root / "scripts" / "warm.sh")]

result = subprocess.run(command, cwd=root, check=False)
sys.exit(result.returncode)
