Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

' Obtener la ruta del script actual
scriptPath = fso.GetParentFolderName(WScript.ScriptFullName)

' Cambiar al directorio del script
WshShell.CurrentDirectory = scriptPath

' Ejecutar el script de Node.js en segundo plano (sin ventana visible)
WshShell.Run "node sincronizacion-permanente.js", 0, False

' El script se ejecuta en segundo plano y no muestra ventana
