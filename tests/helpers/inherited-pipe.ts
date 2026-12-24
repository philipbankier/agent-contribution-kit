/** Real OS pipe-inheritance fixture. No agent/client authentication or model calls. */
import assert from 'node:assert/strict';
import { writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
export interface PipeFacts { stage: 'ready'|'holding'|'finished'; parent_pid: number; child_pid: number; pipe_valid: boolean; parent_exited: boolean; write_succeeded: boolean; error: number }
export async function inheritedPipeFixture(directory: string, mode: 'hold'|'late') {
  const state = join(directory, 'pipe-facts.json'), finished = join(directory, 'pipe-finished');
  let executable: string, argv: string[];
  if (process.platform === 'win32') {
    executable = join(directory, 'inherited pipe.exe');
    const source = join(directory, 'inherited pipe.cs'), compiler = join(directory, 'compile inherited pipe.ps1');
    // Node->Node stdio forwarding is not a reliable Win32 handle-inheritance
    // fixture. Duplicate inheritable standard handles and use the documented
    // CreateProcess/STARTF_USESTDHANDLES contract directly instead.
    await writeFile(source, String.raw`using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Runtime.InteropServices;
class PipeFixture {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Startup {
    public int cb; public string reserved, desktop, title;
    public int x, y, width, height, xChars, yChars, fill, flags;
    public short show, reservedBytes; public IntPtr reservedPointer, input, output, error;
  }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process, thread; public int pid, tid; }
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
  [DllImport("kernel32.dll", SetLastError=true)] static extern uint GetFileType(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool DuplicateHandle(IntPtr sourceProcess, IntPtr source, IntPtr targetProcess, out IntPtr target, uint access, bool inherit, uint options);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string cwd, ref Startup startup, out ProcessInfo result);
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool WriteFile(IntPtr handle, byte[] bytes, uint length, out uint written, IntPtr overlapped);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  static void Need(bool ok, string operation) { if (!ok) throw new Exception(operation + " Win32=" + Marshal.GetLastWin32Error()); }
  static void Facts(string path, string stage, int parent, bool pipe, bool exited, bool written, int error) {
    string json = "{\"stage\":\"" + stage + "\",\"parent_pid\":" + parent + ",\"child_pid\":" + Process.GetCurrentProcess().Id + ",\"pipe_valid\":" + pipe.ToString().ToLowerInvariant() + ",\"parent_exited\":" + exited.ToString().ToLowerInvariant() + ",\"write_succeeded\":" + written.ToString().ToLowerInvariant() + ",\"error\":" + error + "}";
    File.WriteAllText(path, json);
  }
  static int Main(string[] args) {
    var watchdog = new Thread(() => { Thread.Sleep(25000); Environment.Exit(98); }); watchdog.IsBackground=true; watchdog.Start();
    try {
      bool child=args[0]=="child"; string mode=args[child?1:0]; string encoded=args[child?2:1];
      string directory=Encoding.UTF8.GetString(Convert.FromBase64String(encoded));
      string facts=Path.Combine(directory,"pipe-facts.json"), ready=Path.Combine(directory,"pipe-ready"), finished=Path.Combine(directory,"pipe-finished");
      if (child) {
        int parent=int.Parse(args[3]); IntPtr parentHandle=OpenProcess(0x00100000,false,parent); Need(parentHandle!=IntPtr.Zero,"OpenProcess parent");
        IntPtr output=GetStdHandle(-11); bool pipe=GetFileType(output)==3; Need(pipe,"Inherited stdout is a pipe");
        Facts(facts,"ready",parent,pipe,false,false,0); File.WriteAllText(ready,"ready");
        bool exited=WaitForSingleObject(parentHandle,5000)==0; CloseHandle(parentHandle); Need(exited,"Wait for parent exit");
        if(mode=="late") Thread.Sleep(200);
        byte[] bytes=Encoding.UTF8.GetBytes(mode=="late"?"late-child":"descendant-ready"); uint written;
        bool ok=WriteFile(output,bytes,(uint)bytes.Length,out written,IntPtr.Zero) && written==bytes.Length;
        int error=ok?0:Marshal.GetLastWin32Error(); Facts(facts,"holding",parent,pipe,true,ok,error); Need(ok,"Write after parent exit");
        if(mode=="hold") Thread.Sleep(17000);
        Facts(facts,"finished",parent,pipe,true,true,0); File.WriteAllText(finished,"finished"); return 0;
      }
      IntPtr current=GetCurrentProcess(), outputHandle, errorHandle, inputHandle;
      Need(DuplicateHandle(current,GetStdHandle(-11),current,out outputHandle,0,true,2),"Duplicate stdout");
      Need(DuplicateHandle(current,GetStdHandle(-12),current,out errorHandle,0,true,2),"Duplicate stderr");
      Need(DuplicateHandle(current,GetStdHandle(-10),current,out inputHandle,0,true,2),"Duplicate stdin");
      Startup startup=new Startup(); startup.cb=Marshal.SizeOf(typeof(Startup)); startup.flags=0x100; startup.output=outputHandle; startup.error=errorHandle; startup.input=inputHandle;
      string self=System.Reflection.Assembly.GetExecutingAssembly().Location;
      var command=new StringBuilder("\""+self+"\" child "+mode+" "+encoded+" "+Process.GetCurrentProcess().Id);
      ProcessInfo info; bool launched=CreateProcess(self,command,IntPtr.Zero,IntPtr.Zero,true,0x08000000,IntPtr.Zero,directory,ref startup,out info);
      CloseHandle(inputHandle); CloseHandle(outputHandle); CloseHandle(errorHandle); Need(launched,"CreateProcess"); CloseHandle(info.thread);
      var wait=Stopwatch.StartNew();
      while(!File.Exists(ready)) { Need(WaitForSingleObject(info.process,0)!=0,"Child exited before readiness"); if(wait.ElapsedMilliseconds>5000) throw new Exception("Child readiness timeout"); Thread.Sleep(10); }
      CloseHandle(info.process); return 0;
    } catch(Exception error) { Console.Error.WriteLine(error.ToString()); return 97; }
  }
}
`);
    await writeFile(compiler, 'param([string]$SourcePath, [string]$OutputPath)\n$ErrorActionPreference = "Stop"\nAdd-Type -TypeDefinition ([System.IO.File]::ReadAllText($SourcePath)) -Language CSharp -OutputAssembly $OutputPath -OutputType ConsoleApplication\n');
    const built = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', compiler, source, executable], { encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true });
    assert.equal(built.error, undefined); assert.equal(built.status, 0, built.stderr);
    argv = [mode, Buffer.from(directory).toString('base64')];
  } else {
    executable = process.execPath;
    const child = join(directory, 'inherited-pipe-child.cjs'), parent = join(directory, 'inherited-pipe-parent.cjs');
    await writeFile(child, `const fs=require('node:fs');const [mode,state,finished,parentText]=process.argv.slice(2);const parent=Number(parentText),stat=fs.fstatSync(1);const facts={stage:'ready',parent_pid:parent,child_pid:process.pid,pipe_valid:stat.isFIFO()||stat.isSocket(),parent_exited:false,write_succeeded:false,error:0};const save=()=>fs.writeFileSync(state,JSON.stringify(facts));save();process.send('ready');const started=Date.now();const timer=setInterval(()=>{try{process.kill(parent,0);if(Date.now()-started>5000)throw Error('Parent did not exit');}catch(error){if(error.code!=='ESRCH'){process.stderr.write(String(error));process.exit(97);}clearInterval(timer);facts.parent_exited=true;setTimeout(()=>{try{const text=mode==='late'?'late-child':'descendant-ready';facts.write_succeeded=fs.writeSync(1,text)===Buffer.byteLength(text);facts.stage='holding';save();setTimeout(()=>{facts.stage='finished';save();fs.writeFileSync(finished,'finished');},mode==='hold'?17000:0);}catch(error){facts.error=1;save();process.stderr.write(String(error));process.exit(97);}},mode==='late'?200:0);}},10);setTimeout(()=>process.exit(98),25000).unref();`);
    await writeFile(parent, `const child=require('node:child_process').spawn(process.execPath,${JSON.stringify([child, mode, state, finished])}.concat(String(process.pid)),{stdio:['ignore',1,2,'ipc']});child.once('error',error=>{console.error(error);process.exit(96)});child.once('message',message=>{if(message==='ready')process.exit(0)});setTimeout(()=>{child.kill();process.exit(95)},5000);`);
    argv = [parent];
  }
  return {
    executable, argv,
    facts: async (): Promise<PipeFacts> => {
      const deadline = Date.now() + 6000; let latest: PipeFacts | undefined;
      while (Date.now() < deadline) {
        try { latest = JSON.parse(await readFile(state, 'utf8')) as PipeFacts; if (latest.stage !== 'ready') return latest; }
        catch (error) { if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      if (latest) return latest;
      throw new Error('The native descendant did not record a valid pipe handshake.');
    },
    // The Windows descendant outlives the probe's timeout deliberately. Let its
    // bounded self-termination release the executable before removing the fixture.
    cleanup: async () => {
      const deadline = Date.now() + 27_000;
      while (Date.now() < deadline) {
        try { await readFile(finished); await new Promise(resolve => setTimeout(resolve, 100)); return; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        try {
          const current = JSON.parse(await readFile(state, 'utf8')) as PipeFacts;
          try {
            process.kill(current.child_pid, 0);
            // The child may exit after the existence check, even mid-read of /proc.
            if (process.platform === 'linux' && /\) Z /.test(await readFile(`/proc/${current.child_pid}/stat`, 'utf8'))) return;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ESRCH') return;
            throw error;
          }
        } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    },
  };
}
