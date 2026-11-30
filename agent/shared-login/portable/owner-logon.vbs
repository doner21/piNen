Option Explicit
Dim args, i, command, shell
Set args = WScript.Arguments
If args.Count <> 4 Then WScript.Quit 64
command = ""
For i = 0 To args.Count - 1
    If InStr(args(i), Chr(34)) Or InStr(args(i), vbCr) Or InStr(args(i), vbLf) Then WScript.Quit 64
    If i > 0 Then command = command & " "
    command = command & Chr(34) & args(i) & Chr(34)
Next
Set shell = CreateObject("WScript.Shell")
WScript.Quit shell.Run(command, 0, True)
