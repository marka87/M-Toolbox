// Compiled together with Storage.cs. No renderer-supplied source paths or commands.
public static partial class Storage {
    static readonly System.Text.RegularExpressions.Regex HttpFile =
        new System.Text.RegularExpressions.Regex(@"^http-v2\\(?:[a-f0-9]\\){5}([a-f0-9]{56})(?:\.body)?$");

    static void CheckName(string name) {
        if (name.Length==0 || name.EndsWith(".") || name.EndsWith(" ") ||
            name.IndexOfAny(Path.GetInvalidFileNameChars())>=0 ||
            System.Text.RegularExpressions.Regex.IsMatch(name,@"(?i)^(con|prn|aux|nul|com\d|lpt\d)(\.|$)"))
            throw new IOException("Invalid cache name");
    }

    static void Folder(string path,Action action) {
        Info i;
        using(var pin=Open(path,false,out i)) {
            if ((i.attrs & 16)==0) throw new IOException("Not a folder");
            action();
        }
    }

    static void CacheRoots(string source,string target,Action action) {
        foreach(string root in new[]{source,target}) {
            if(root.Length<4 || root.Length>230 || Path.GetFullPath(root)!=root ||
               new DriveInfo(root.Substring(0,3)).DriveFormat!="NTFS") throw new IOException("NTFS required");
            foreach(string part in root.Substring(3).Split('\\')) CheckName(part);
        }
        WithParents(source,delegate {
            Folder(source,delegate {
                WithParents(target,delegate { Folder(target,action); });
            });
        });
    }

    static void CollectCache(string root,string relative,List<string> files,ref long size) {
        string dir=relative=="" ? root : Path.Combine(root,relative);
        foreach(string item in Directory.GetFileSystemEntries(dir)) {
            string name=Path.GetFileName(item);
            CheckName(name);
            if(relative=="" && name!="http-v2" && name!="http" && name!="wheels" && name!="selfcheck")
                throw new IOException("Unknown pip cache entry");
            string key=Path.Combine(relative,name);
            Info i;
            using(var h=Open(item,false,out i)) {
                if((i.attrs & 16)!=0) CollectCache(root,key,files,ref size);
                else {
                    if(relative=="" || i.links!=1 || (i.attrs & 0x4017)!=0) throw new IOException("Protected file");
                    files.Add(key);
                    size=checked(size+(((long)i.sizeHigh<<32)|i.sizeLow));
                }
            }
        }
    }

    static void PrivateDirectory(string path) {
        var acl=new DirectorySecurity();
        acl.SetAccessRuleProtection(true,false);
        acl.AddAccessRule(new FileSystemAccessRule(WindowsIdentity.GetCurrent().User,
            FileSystemRights.FullControl,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,
            PropagationFlags.None,AccessControlType.Allow));
        Directory.CreateDirectory(path,acl);
    }

    static void WithCacheFile(string root,string relative,bool create,Action<string> action) {
        var handles=new Stack<SafeFileHandle>();
        try {
            string p=root;
            foreach(string part in Path.GetDirectoryName(relative).Split('\\')) {
                p=Path.Combine(p,part);
                if(create && !Directory.Exists(p)) PrivateDirectory(p);
                Info i;
                handles.Push(Open(p,false,out i));
                if((i.attrs & 16)==0) throw new IOException();
            }
            action(Path.Combine(root,relative));
        } finally { foreach(var h in handles) h.Dispose(); }
    }

    static string CopyOrCompare(string source,string target,string key,bool copy,bool release,string expectedHash=null) {
        string digest=null;
        WithCacheFile(source,key,false,delegate(string from) {
            WithCacheFile(target,key,copy,delegate(string to) {
                Info i;
                using(var h=Open(from,release,out i,true)) {
                    var streams=new long[512];
                    if(i.links!=1 || (i.attrs & 0x4017)!=0 ||
                       !GetFileInformationByHandleEx(h,7,streams,4096) || (uint)streams[0]!=0)
                        throw new IOException("Unsupported cache file");
                    using(var input=new FileStream(h,FileAccess.Read)) {
                        digest=Hash(input);
                        if(copy) {
                            using(var output=new FileStream(to,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                                input.Position=0;
                                input.CopyTo(output);
                                output.Flush(true);
                                long created=((long)i.createdHigh<<32)|i.createdLow;
                                long accessed=((long)i.accessHigh<<32)|i.accessLow;
                                long modified=i.Modified;
                                if(!SetFileTime(output.SafeFileHandle,ref created,ref accessed,ref modified))
                                    throw new IOException("Timestamp");
                            }
                        }
                        Info dest;
                        using(var d=Open(to,false,out dest,true)) {
                            if(dest.links!=1 || (dest.attrs & 16)!=0) throw new IOException();
                            using(var output=new FileStream(d,FileAccess.Read)) {
                                if(output.Length!=input.Length || Hash(output)!=digest) throw new IOException("Cache mismatch");
                                if(release) {
                                    if(expectedHash!=digest) throw new IOException("Cache changed");
                                    Discard(h);
                                }
                            }
                        }
                    }
                }
            });
        });
        return digest;
    }

    // Only pip's content-addressed HTTP cache can be reclaimed, never wheels or user files.
    static bool IsHttpMetadata(string root,string key) {
        bool valid=false;
        WithCacheFile(root,key,false,delegate(string file) {
            Info i;
            using(var h=Open(file,false,out i,true))
            using(var input=new FileStream(h,FileAccess.Read)) {
                var prefix=new byte[5];
                valid=input.Read(prefix,0,5)==5 && System.Text.Encoding.ASCII.GetString(prefix)=="cc=4,";
            }
        });
        return valid;
    }
    static bool HttpEntry(string key) {
        var match=HttpFile.Match(key);
        return match.Success && key.Substring(8,10).Replace("\\","")==match.Groups[1].Value.Substring(0,5);
    }
    public static void PipCache(string source,string target,string mode,int count,long expected,string signature) {
        CacheRoots(source,target,delegate {
            var files=new List<string>();
            long bytes=0;
            CollectCache(source,"",files,ref bytes);
            if(files.Count!=count || bytes!=expected || count==0) throw new IOException("Cache changed");
            files.Sort(StringComparer.Ordinal);
            if(mode=="verify") {
                var copied=new List<string>();
                long copiedBytes=0;
                CollectCache(target,"",copied,ref copiedBytes);
                copied.Sort(StringComparer.Ordinal);
                if(copiedBytes!=bytes || copied.Count!=files.Count) throw new IOException("Unexpected destination data");
                for(int n=0;n<files.Count;n++) if(files[n]!=copied[n]) throw new IOException("Unexpected destination file");
            }
            if(mode=="copy") {
                if(Directory.GetFileSystemEntries(target).Length!=0 ||
                    new DriveInfo(target.Substring(0,3)).AvailableFreeSpace<bytes) throw new IOException("Destination changed");
            }
            var hashes=new Dictionary<string,string>();
            var http=new HashSet<string>();
            var records=new System.Text.StringBuilder();
            int eligible=0,done=0;
            long reclaim=0;
            foreach(string key in files) {
                string hash=CopyOrCompare(source,target,key,mode=="copy",false);
                records.Append(key).Append('\0').Append(hash).Append('\n');
                if(HttpEntry(key) && !key.EndsWith(".body") && IsHttpMetadata(source,key)) http.Add(key);
                if(http.Contains(key) || (key.EndsWith(".body") && http.Contains(key.Substring(0,key.Length-5)))) {
                    hashes[key]=hash;
                    eligible++;
                    WithCacheFile(source,key,false,delegate(string file) {
                        Info i;
                        using(var h=Open(file,false,out i)) {
                            var data=new long[3];
                            if(GetFileInformationByHandleEx(h,1,data,24)) reclaim+=data[0];
                        }
                    });
                }
                if(++done%32==0) Console.WriteLine("progress|"+done);
            }
            string checksum;
            using(var sha=System.Security.Cryptography.SHA256.Create())
                checksum=Convert.ToBase64String(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(records.ToString())));
            if(mode!="copy" && checksum!=signature) throw new IOException("Cache changed");
            if(mode=="review") {
                if(eligible>100000) throw new IOException("Preview limit");
                foreach(string key in hashes.Keys) Console.WriteLine("path|"+key);
            }
            if(mode=="release") {
                foreach(var process in System.Diagnostics.Process.GetProcesses()) {
                    using(process) if(System.Text.RegularExpressions.Regex.IsMatch(process.ProcessName,@"(?i)^(py|pythonw?|pip)([0-9.]+)?$"))
                        throw new IOException("Application running");
                }
                foreach(string key in files) if(hashes.ContainsKey(key))
                    CopyOrCompare(source,target,key,false,true,hashes[key]);
            }
            Console.WriteLine("verified|"+checksum+"|"+eligible+"|"+reclaim);
        });
    }
}
