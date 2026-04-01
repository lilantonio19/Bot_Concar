Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

' Obtener ruta del script
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
scriptPath = scriptDir & "\sincronizacion-tiempo-real.js"

' Obtener ruta de Node.js
Set WshEnv = WshShell.Environment("PROCESS")
nodePath = WshEnv("ProgramFiles") & "\nodejs\node.exe"

' Verificar si Node.js existe
If Not fso.FileExists(nodePath) Then
    nodePath = WshShell.ExpandEnvironmentStrings("%ProgramFiles(x86)%\nodejs\node.exe")
End If

' Crear comando
cmd = """" & nodePath & """ """ & scriptPath & """"

' Obtener carpeta de inicio
startupFolder = WshShell.SpecialFolders("Startup")
shortcutPath = startupFolder & "\Sincronizacion Extraccion Excel.lnk"

' Crear acceso directo
Set shortcut = WshShell.CreateShortcut(shortcutPath)
shortcut.TargetPath = nodePath
shortcut.Arguments = """" & scriptPath & """"
shortcut.WorkingDirectory = scriptDir
shortcut.WindowStyle = 0
shortcut.Save

WScript.Echo "OK: Acceso directo creado en inicio automatico"
WScript.Echo "La sincronizacion se iniciara al iniciar Windows"

