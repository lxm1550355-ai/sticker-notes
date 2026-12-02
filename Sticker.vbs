Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = dir
electronExe = dir & "\node_modules\electron\dist\electron.exe"
shell.Run """" & electronExe & """ .", 0, False
