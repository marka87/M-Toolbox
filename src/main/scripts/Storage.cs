using System;
using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static partial class Storage {
    const uint Skip = 0x400 | 0x1000 | 0x40000 | 0x400000;
    const uint OpenMetadata = 0x02000000 | 0x00200000 | 0x00100000;
    [StructLayout(LayoutKind.Sequential)]
    struct Info {
        public uint attrs, createdLow, createdHigh, accessLow, accessHigh, low, high,
                    volume, sizeHigh, sizeLow, links, indexHigh, indexLow;
        public long Modified { get { return ((long)high << 32) | low; } }
        public string Id { get { return volume + "-" + indexHigh + "-" + indexLow; } }
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct Entry {
        public uint attrs;
        public System.Runtime.InteropServices.ComTypes.FILETIME created, accessed, modified;
        public uint high, low, reserved, reserved2;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=14)] public string shortName;
    }
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFile(string path,uint access,uint share,IntPtr security,uint mode,uint flags,IntPtr template);
    [DllImport("kernel32")] static extern bool GetFileInformationByHandle(SafeFileHandle h,out Info info);
    [DllImport("kernel32")] static extern bool GetFileInformationByHandleEx(SafeFileHandle h,int kind,[Out] long[] data,int length);
    [DllImport("kernel32")] static extern bool SetFileInformationByHandle(SafeFileHandle h,int kind,ref int value,int length);
    [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern IntPtr FindFirstFile(string path,out Entry e);
    [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool FindNextFile(IntPtr h,out Entry e);
    [DllImport("kernel32")] static extern bool FindClose(IntPtr h);

    static SafeFileHandle Open(string p, bool remove, out Info i, bool read=false) {
        var h = CreateFile(@"\\?\" + p, remove ? 0x80010000u : read ? 0x80000000u : 0x80u, remove ? 0u : read ? 1u : 3u,
                           IntPtr.Zero,3,OpenMetadata,IntPtr.Zero);
        if(h.IsInvalid) {
            int error=Marshal.GetLastWin32Error();
            h.Dispose();
            if(error==2 || error==3) throw new FileNotFoundException();
            throw new IOException("Unavailable");
        }
        if (!GetFileInformationByHandle(h,out i) || (i.attrs & Skip)!=0) {
            h.Dispose();
            throw new IOException("Unavailable or redirected");
        }
        return h;
    }
    static void WithParents(string root, Action action) {
        if (new DriveInfo(root.Substring(0,3)).DriveType != DriveType.Fixed) throw new IOException("Fixed drives only");
        var handles = new Stack<SafeFileHandle>();
        try {
            for (int n=3; n<root.Length; ) {
                Info i;
                handles.Push(Open(root.Substring(0,n),false,out i));
                n=root.IndexOf('\\',n+1);
                if(n<0) break;
            }
            action();
        } finally { foreach(var h in handles) h.Dispose(); }
    }
    static HashSet<string> linked = new HashSet<string>();
    static int sequence;
    static void Walk(string p,string name,int parent,int depth) {
        if(depth>512 || p.Length>32760) { Console.WriteLine("!"+parent); return; }
        Info i;
        try {
            using(var h=Open(p,false,out i)) {
                bool dir=(i.attrs & 16)!=0;
                long bytes=0;
                string status="";
                if(!dir) {
                    var data=new long[3];
                    if(!GetFileInformationByHandleEx(h,1,data,24)) throw new IOException();
                    // FileCompressionInfo reports physical allocation for compressed and sparse streams.
                    if ((i.attrs & 0xA00)!=0 && !GetFileInformationByHandleEx(h,8,data,24)) throw new IOException();
                    bytes=data[0];
                    if(i.links>1) {
                        status="shared";
                        if(!linked.Add(i.Id)) { bytes=0; status="link"; }
                    }
                }
                int id=sequence++;
                Console.WriteLine("{0}\t{1}\t{2}\t{3}\t{4}\t{5}\t{6}\t{7}",parent,dir?1:0,
                    dir ? 0L : ((long)i.sizeHigh<<32)|i.sizeLow,bytes,i.Modified,status,name,
                    name.EndsWith(".log",StringComparison.OrdinalIgnoreCase)?i.Id:"");
                if(!dir) return;
                var prefix=p.TrimEnd('\\')+"\\";
                Entry e;
                var find=FindFirstFile(@"\\?\"+prefix+"*",out e);
                if(find==new IntPtr(-1)) {
                    if(Marshal.GetLastWin32Error()!=2) Console.WriteLine("!"+id);
                    return;
                }
                try {
                    do {
                        if(e.name=="." || e.name=="..") continue;
                        if((e.attrs & Skip)!=0 || e.name.IndexOfAny(new char[]{'\t','\r','\n'})>=0)
                            Console.WriteLine("!"+id);
                        else Walk(prefix+e.name,e.name,id,depth+1);
                    } while(FindNextFile(find,out e));
                    if(Marshal.GetLastWin32Error()!=18) Console.WriteLine("!"+id);
                } finally { FindClose(find); }
            }
        } catch(FileNotFoundException) {
            if(parent!=0 || depth!=0) Console.WriteLine("!"+parent);
        } catch(IOException) { Console.WriteLine("!"+parent); }
    }
    public static string Digest(string p,long size,long date) {
        string result="";
        WithParents(p,delegate {
            Info i;
            using(var h=Open(p,false,out i,true)) {
                if(i.links!=1 || (i.attrs & 0x4016)!=0 ||
                    i.Modified/10000-11644473600000!=date ||
                    (((long)i.sizeHigh<<32)|i.sizeLow)!=size) return;
                using(var stream=new FileStream(h,FileAccess.Read))
                using(var hash=System.Security.Cryptography.SHA256.Create())
                    result=Convert.ToBase64String(hash.ComputeHash(stream));
            }
        });
        return result;
    }
    public static void Destination(string p) {
        WithParents(p,delegate {
            Info i;
            using(var h=Open(p,false,out i)) {
                if((i.attrs & 16)==0) throw new IOException();
                Console.WriteLine(new DriveInfo(p.Substring(0,3)).AvailableFreeSpace);
                Console.WriteLine(Directory.GetFileSystemEntries(p).Length);
            }
        });
    }
    public static void ScanGroup(string roots) {
        sequence=1;
        linked.Clear();
        foreach(string root in roots.Split('|')) {
            try { WithParents(root,delegate { Walk(root,root,0,0); }); }
            catch(FileNotFoundException) { }
            catch(IOException) { Console.WriteLine("!0"); }
        }
    }
    public static void Scan(string p) {
        sequence=0;
        linked.Clear();
        WithParents(p,delegate { Walk(p,p,-1,0); });
    }
    // Delete through the same exclusive handle used for identity and content checks.
    static void Rename(SafeFileHandle h,string target) {
        WithParents(target,delegate {
            // FILE_RENAME_INFO, ReplaceIfExists = FALSE. Windows refuses cross-volume renames.
            byte[] name=System.Text.Encoding.Unicode.GetBytes(@"\??\"+target);
            int lengthOffset=IntPtr.Size*2;
            int length=lengthOffset+4+name.Length+2;
            var buffer=Marshal.AllocHGlobal(length);
            try {
                Marshal.Copy(new byte[length],0,buffer,length);
                Marshal.WriteInt32(buffer,lengthOffset,name.Length);
                Marshal.Copy(name,0,IntPtr.Add(buffer,lengthOffset+4),name.Length);
                if(!SetFileInformationByHandle(h,3,buffer,length)) throw new IOException();
            } finally { Marshal.FreeHGlobal(buffer); }
        });
    }
    [DllImport("kernel32")]
    static extern bool SetFileInformationByHandle(SafeFileHandle h,int kind,IntPtr value,int length);
    [DllImport("kernel32")]
    static extern bool SetFileTime(SafeFileHandle h,ref long created,ref long accessed,ref long modified);

    static string Hash(FileStream stream) {
        stream.Position=0;
        using(var sha=System.Security.Cryptography.SHA256.Create())
            return Convert.ToBase64String(sha.ComputeHash(stream));
    }
    static void Discard(SafeFileHandle handle) {
        int yes=1;
        if(!SetFileInformationByHandle(handle,4,ref yes,4)) throw new IOException();
    }
    static void Transfer(FileStream source,Info original,string target,string digest) {
        WithParents(target,delegate {
            var drive=new DriveInfo(target.Substring(0,3));
            // Reject alternate streams and attributes we cannot preserve on a new file.
            var streams=new long[512];
            if(drive.DriveFormat!="NTFS" || drive.AvailableFreeSpace<source.Length ||
               (original.attrs & ~0xA0u)!=0 ||
               !GetFileInformationByHandleEx(source.SafeFileHandle,7,streams,4096) ||
               (uint)streams[0]!=0 || streams[1]!=source.Length) throw new IOException();
            var acl=new FileSecurity();
            acl.SetAccessRuleProtection(true,false);
            acl.AddAccessRule(new FileSystemAccessRule(WindowsIdentity.GetCurrent().User,
                FileSystemRights.FullControl,AccessControlType.Allow));
            string temp=target+"."+Guid.NewGuid().ToString("N")+".partial";
            using(var copy=new FileStream(temp,FileMode.CreateNew,
                FileSystemRights.Read | FileSystemRights.Write | FileSystemRights.Delete,
                FileShare.None,65536,FileOptions.WriteThrough,acl)) {
                bool published=false;
                try {
                    source.Position=0;
                    source.CopyTo(copy);
                    copy.Flush(true);
                    if(source.Length!=copy.Length || Hash(copy)!=digest) throw new IOException();
                    long created=((long)original.createdHigh<<32)|original.createdLow;
                    long accessed=((long)original.accessHigh<<32)|original.accessLow;
                    long modified=original.Modified;
                    Info dest;
                    var allocation=new long[3];
                    if(!SetFileTime(copy.SafeFileHandle,ref created,ref accessed,ref modified) ||
                       !GetFileInformationByHandle(copy.SafeFileHandle,out dest) || dest.Modified!=modified ||
                       !GetFileInformationByHandleEx(copy.SafeFileHandle,1,allocation,24)) throw new IOException();
                    // Wait for the worker and SQLite manifest before committing the transfer.
                    Console.WriteLine("ready|"+dest.Id+"|"+digest+"|"+allocation[0]);
                    Console.Out.Flush();
                    if(Console.ReadLine()!="commit") throw new IOException();
                    Rename(copy.SafeFileHandle,target);
                    published=true;
                    Discard(source.SafeFileHandle);
                } finally {
                    if(!published) Discard(copy.SafeFileHandle);
                }
            }
        });
    }
    public static void RemoveLog(string p,string id,string stamp,string target="",string expected="") {
        WithParents(p,delegate {
            Info i;
            using(var h=Open(p,true,out i)) {
                if(i.Id!=id || i.Modified.ToString()!=stamp || i.links!=1 || (i.attrs & 0x4017)!=0 ||
                   i.Modified>DateTime.UtcNow.AddDays(-30).ToFileTimeUtc()) throw new IOException();
                using(var stream=new FileStream(h,FileAccess.Read)) {
                    byte[] header=new byte[128];
                    int n=stream.Read(header,0,header.Length);
                    if(!System.Text.Encoding.UTF8.GetString(header,0,n).StartsWith("0 verbose cli ")) throw new IOException();
                    bool cross=target.Length>0 && !String.Equals(p.Substring(0,3),target.Substring(0,3),StringComparison.OrdinalIgnoreCase);
                    string digest=(cross || expected.Length>0)?Hash(stream):"";
                    if(expected.Length>0 && expected!=digest) throw new IOException();
                    if(cross && new DriveInfo(p.Substring(0,3)).DriveFormat!="NTFS") throw new IOException();
                    if(cross) Transfer(stream,i,target,digest);
                    else if(target.Length>0) Rename(h,target);
                    else Discard(h);
                }
            }
        });
    }
}
