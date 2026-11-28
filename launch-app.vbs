Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "C:\Users\K&I Computers\.gemini\antigravity\scratch"
WshShell.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""C:\Users\K&I Computers\.gemini\antigravity\scratch\run-desktop.ps1""", 0, False
