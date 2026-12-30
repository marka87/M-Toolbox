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

    static readonly Dictionary<string,string[]> RootEntries=new Dictionary<string,string[]> {
        {"OLLAMA_MODELS",new[]{"blobs","manifests","manifests-v2","metadata"}},
        {"HF_HUB_CACHE",new[]{".locks","version.txt","version_diffusers_cache.txt"}},
        {"lmStudio",new string[0]},
        {"PIP_CACHE_DIR",new[]{"http-v2","http","wheels","selfcheck"}},
        {"NPM_CONFIG_CACHE",new[]{"_cacache","_logs","_npx","_prebuilds","_libvips","_update-notifier-last-checked","node-sass","electron"}},
        {"GRADLE_USER_HOME",new[]{"caches","daemon","wrapper","native","workers","notifications","android","kotlin-profile","jdks","init.d","init.gradle","init.gradle.kts","gradle.properties",".tmp",".kotlin","kotlin","build-scan-data","vcs-1","enterprise","previous-build.bin","profiling","build-cache","configuration-cache"}},
        {"CARGO_HOME",new[]{"bin","registry","git","config","config.toml","credentials","credentials.toml",".crates.toml",".crates2.json",".global-cache",".package-cache",".package-cache-mutate",".rustc_info.json","env","env.fish"}},
        {"RUSTUP_HOME",new[]{"downloads","tmp","toolchains","update-hashes","settings.toml","overrides","version"}}
    };
    static bool ModelStorage(string variable) {
        return variable=="OLLAMA_MODELS" || variable=="HF_HUB_CACHE" || variable=="lmStudio";
    }
    static bool AllowedRoot(string variable,string name,bool directory) {
        if(variable=="lmStudio")
            return directory || System.Text.RegularExpressions.Regex.IsMatch(name,@"(?i)\.(gguf|safetensors|onnx)$");
        if(variable=="HF_HUB_CACHE" && directory &&
            System.Text.RegularExpressions.Regex.IsMatch(name,@"^(models|datasets|spaces)--.+")) return true;
        if(variable=="OLLAMA_MODELS" && !directory) return false;
        return Array.IndexOf(RootEntries[variable],name)>=0;
    }
    static string Child(string dir,string name) { return dir==""?name:dir+"\\"+name; }
    static void CollectCache(string variable,string root,string relative,List<string> files,List<string> dirs,ref long size) {
        string dir=relative=="" ? root : Child(root,relative);
        if(dir.Length>32000 || relative.Split('\\').Length>512) throw new IOException("Path too long");
        Entry entry;
        var find=FindFirstFile(@"\\?\"+dir+@"\*",out entry);
        if(find==new IntPtr(-1)) {
            if(Marshal.GetLastWin32Error()==2) return;
            throw new IOException("Cannot enumerate");
        }
        try {
            do {
                string name=entry.name;
                if(name=="." || name=="..") continue;
                CheckName(name);
                if((entry.attrs & Skip)!=0) throw new IOException("Redirected file");
                if(ModelStorage(variable) && System.Text.RegularExpressions.Regex.IsMatch(name,
                   @"(?i)^(\.git|\.ssh|\.env($|\.)|\.sandbox|credentials|token$|stored_tokens$|auth\.json$|sessions$|conversations$|id_ed25519|projects$)|\.(key|pem|pfx|db|sqlite3?|vhdx?|vmdk|vdi|qcow2|incomplete|partial|part)$|-partial(-[0-9]+)?$"))
                    throw new IOException("Protected or incomplete model storage");
                if(relative=="" && !AllowedRoot(variable,name,(entry.attrs & 16)!=0))
                    throw new IOException("Unknown home entry");
                string key=Child(relative,name);
                Info i;
                using(var h=Open(Child(root,key),false,out i)) {
                    if((i.attrs & 16)!=0) {
                        dirs.Add(key);
                        CollectCache(variable,root,key,files,dirs,ref size);
                    } else {
                        if((i.attrs & 0x4004)!=0 || (variable=="PIP_CACHE_DIR" && (relative=="" || i.links!=1)))
                            throw new IOException("Protected file");
                        files.Add(key);
                        size=checked(size+(((long)i.sizeHigh<<32)|i.sizeLow));
                    }
                }
            } while(FindNextFile(find,out entry));
            if(Marshal.GetLastWin32Error()!=18) throw new IOException("Incomplete directory");
        } finally { FindClose(find); }
    }

    [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern bool CreateDirectory(string path,IntPtr security);
    // Each new tool home is a private child of the explicitly selected empty folder.
    static void PrepareHome(string target) {
        WithParents(target,delegate {
            var parent=Path.GetDirectoryName(target);
            if(Directory.GetFileSystemEntries(parent).Length!=0) throw new IOException("Directory occupied");
            PrivateDirectory(target);
            var acl=Directory.GetAccessControl(target);
            if(!acl.AreAccessRulesProtected || !acl.GetOwner(typeof(SecurityIdentifier)).Equals(WindowsIdentity.GetCurrent().User))
                throw new IOException("Private target required");
        });
    }
    static void PrivateDirectory(string path) {
        var acl=new DirectorySecurity();
        acl.SetAccessRuleProtection(true,false);
        acl.AddAccessRule(new FileSystemAccessRule(WindowsIdentity.GetCurrent().User,
            FileSystemRights.FullControl,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,
            PropagationFlags.None,AccessControlType.Allow));
        Directory.CreateDirectory(path,acl);
    }

    static void WithCacheFile(string root,string relative,Action<string> action) {
        var handles=new Stack<SafeFileHandle>();
        try {
            string p=root;
            var parts=relative.Split('\\');
            for(int n=0;n<parts.Length-1;n++) {
                p=Child(p,parts[n]);
                Info i;
                handles.Push(Open(p,false,out i));
                if((i.attrs & 16)==0) throw new IOException();
            }
            action(Child(root,relative));
        } finally { foreach(var h in handles) h.Dispose(); }
    }

    // Hash the source during copying, then read back the destination through a separate handle.
    static long processedBytes, lastReport;
    static readonly byte[] digestBuffer=new byte[1048576];
    static string StreamDigest(FileStream input,FileStream output) {
        input.Position=0;
        using(var sha=System.Security.Cryptography.SHA256.Create()) {
            var buffer=digestBuffer;
            int n;
            while((n=input.Read(buffer,0,buffer.Length))>0) {
                sha.TransformBlock(buffer,0,n,null,0);
                if(output!=null) output.Write(buffer,0,n);
                processedBytes+=n;
                if(processedBytes-lastReport>=67108864) {
                    Console.WriteLine("bytes|"+processedBytes);
                    lastReport=processedBytes;
                }
            }
            sha.TransformFinalBlock(buffer,0,0);
            return Convert.ToBase64String(sha.Hash);
        }
    }
    static string CopyOrCompare(string source,string target,string key,bool copy,bool release,string expectedHash=null) {
        string digest=null;
        WithCacheFile(source,key,delegate(string from) {
            WithCacheFile(target,key,delegate(string to) {
                Info i;
                using(var h=Open(from,release,out i,true)) {
                    var streams=new long[512];
                    if((release && (i.links!=1 || (i.attrs & 3)!=0)) || (i.attrs & 0x4014)!=0 ||
                       !GetFileInformationByHandleEx(h,7,streams,4096) || (uint)streams[0]!=0)
                        throw new IOException("Unsupported cache file");
                    using(var input=new FileStream(h,FileAccess.Read)) {
                        if(!copy) digest=StreamDigest(input,null);
                        else {
                            // CREATE_NEW and exclusive access. Multiple source links are copied independently.
                            using(var createdFile=CreateFile(@"\\?\"+to,0x40000000u,0,IntPtr.Zero,1,i.attrs & 0x23u,IntPtr.Zero))
                            using(var output=new FileStream(createdFile,FileAccess.Write)) {
                                digest=StreamDigest(input,output);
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
                                if(output.Length!=input.Length || StreamDigest(output,null)!=digest) throw new IOException("Cache mismatch");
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
        WithCacheFile(root,key,delegate(string file) {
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
    // Match canonical content-addressed paths, then check the package manager's own digest.
    static bool IsDownload(string variable,string source,string key,string sha256) {
        string expected;
        if(variable=="CARGO_HOME") return CargoArchive(source,key,Hex(Convert.FromBase64String(sha256)));
        if(variable=="RUSTUP_HOME" && System.Text.RegularExpressions.Regex.IsMatch(key,@"^downloads\\[a-f0-9]{64}$"))
            return Hex(Convert.FromBase64String(sha256))==key.Substring(10);
        if(variable=="NPM_CONFIG_CACHE" && System.Text.RegularExpressions.Regex.IsMatch(key,@"^_cacache\\content-v2\\sha512\\[a-f0-9]{2}\\[a-f0-9]{2}\\[a-f0-9]{124}$"))
            expected=key.Substring(@"_cacache\content-v2\sha512\".Length).Replace("\\","");
        else if(variable=="GRADLE_USER_HOME" && System.Text.RegularExpressions.Regex.IsMatch(key,@"^caches\\modules-2\\files-2\.1\\[^\\]+\\[^\\]+\\[^\\]+\\[a-f0-9]{40}\\[^\\]+\.(jar|pom|aar|module)$"))
            expected=key.Split('\\')[6];
        else return false;
        bool match=false;
        WithCacheFile(source,key,delegate(string file) {
            Info i;
            using(var h=Open(file,false,out i,true))
            using(var input=new FileStream(h,FileAccess.Read))
            using(var hash=System.Security.Cryptography.HashAlgorithm.Create(expected.Length==40?"SHA1":"SHA512"))
                match=Hex(hash.ComputeHash(input))==expected;
        });
        return match;
    }
    static bool CargoArchive(string root,string key,string digest) {
        var match=System.Text.RegularExpressions.Regex.Match(key,
            @"^registry\\cache\\(index\.crates\.io-[a-f0-9]{16})\\([a-zA-Z0-9_-]+)-(\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.+-]+)?)\.crate$");
        if(!match.Success) return false;
        string name=match.Groups[2].Value.ToLowerInvariant();
        string prefix=name.Length<=2?name.Length.ToString():name.Length==3?"3\\"+name[0]:name.Substring(0,2)+"\\"+name.Substring(2,2);
        string index="registry\\index\\"+match.Groups[1].Value+"\\.cache\\"+prefix+"\\"+name;
        bool found=false;
        try {
            WithCacheFile(root,index,indexPath=> {
                Info i;
                using(var h=Open(indexPath,false,out i,true))
                using(var input=new FileStream(h,FileAccess.Read)) {
                    if(input.Length>16777216) return;
                    using(var reader=new StreamReader(input)) {
                        foreach(string item in reader.ReadToEnd().Split('\0'))
                            if(item.Contains("\"vers\":\""+match.Groups[3].Value+"\"") && item.Contains("\"cksum\":\""+digest+"\"")) found=true;
                    }
                }
            });
        } catch(IOException) { return false; }
        return found;
    }
    static string Hex(byte[] value) { return BitConverter.ToString(value).Replace("-","").ToLowerInvariant(); }

    public static void Migrate(string variable,string source,string target,string mode,int count,long expected,string signature) {
        processedBytes=lastReport=0;
        if(!RootEntries.ContainsKey(variable)) throw new IOException();
        if(ModelStorage(variable)) {
            if(mode!="copy" && mode!="verify") throw new IOException("Read-only originals");
            if(mode=="copy") WithParents(source,delegate {
                Folder(source,delegate {
                    var items=new List<string>();
                    long bytes=0;
                    CollectCache(variable,source,"",items,new List<string>(),ref bytes);
                    if(items.Count!=count || bytes!=expected || count==0) throw new IOException("Model storage changed");
                });
            });
        }
        if(variable!="PIP_CACHE_DIR" && mode=="copy") PrepareHome(target);
        CacheRoots(source,target,delegate {
            var files=new List<string>();
            var dirs=new List<string>();
            long bytes=0;
            CollectCache(variable,source,"",files,dirs,ref bytes);
            if(files.Count!=count || bytes!=expected || count==0) throw new IOException("Cache changed: "+files.Count+"/"+count+" "+bytes+"/"+expected);
            files.Sort(StringComparer.Ordinal);
            if(mode=="verify") {
                var copied=new List<string>();
                long copiedBytes=0;
                var otherDirs=new List<string>();
                CollectCache(variable,target,"",copied,otherDirs,ref copiedBytes);
                if(!new HashSet<string>(dirs).SetEquals(otherDirs)) throw new IOException("Directory changed");
                copied.Sort(StringComparer.Ordinal);
                if(copiedBytes!=bytes || copied.Count!=files.Count) throw new IOException("Unexpected destination data");
                for(int n=0;n<files.Count;n++) if(files[n]!=copied[n]) throw new IOException("Unexpected destination file");
            }
            if(mode=="copy") {
                if(Directory.GetFileSystemEntries(target).Length!=0 ||
                    new DriveInfo(target.Substring(0,3)).AvailableFreeSpace<bytes) throw new IOException("Destination changed");
                foreach(string key in dirs) WithCacheFile(target,key,delegate(string dir) {
                    if(variable=="PIP_CACHE_DIR" && key.IndexOf('\\')<0) PrivateDirectory(dir);
                    else if(!CreateDirectory(@"\\?\"+dir,IntPtr.Zero)) throw new IOException("Create directory");
                });
            }
            var hashes=new Dictionary<string,string>();
            var http=new HashSet<string>();
            var records=new System.Text.StringBuilder();
            int eligible=0,done=0;
            long reclaim=0;
            foreach(string key in files) {
                string hash=CopyOrCompare(source,target,key,mode=="copy",false);
                records.Append(key).Append('\0').Append(hash).Append('\n');
                if(variable=="PIP_CACHE_DIR" && HttpEntry(key) && !key.EndsWith(".body") && IsHttpMetadata(source,key)) http.Add(key);
                if(http.Contains(key) || (key.EndsWith(".body") && http.Contains(key.Substring(0,key.Length-5))) ||
                   IsDownload(variable,source,key,hash)) {
                    hashes[key]=hash;
                    eligible++;
                    WithCacheFile(source,key,delegate(string file) {
                        Info i;
                        using(var h=Open(file,false,out i)) {
                            var data=new long[3];
                            if(i.links!=1 || (i.attrs & 3)!=0) { hashes.Remove(key); eligible--; }
                            else if(GetFileInformationByHandleEx(h,1,data,24)) reclaim+=data[0];
                        }
                    });
                }
                if(++done%32==0) Console.WriteLine("progress|"+done);
            }
            string checksum;
            using(var sha=System.Security.Cryptography.SHA256.Create())
                checksum=Convert.ToBase64String(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(records.ToString())));
            if(mode!="copy" && checksum!=signature) throw new IOException("Cache changed");
            // Attribute or link-count changes must never expand the confirmed selection.
            var selected=new List<string>(hashes.Keys);
            selected.Sort(StringComparer.Ordinal);
            if(mode=="release") {
                using(var sha=System.Security.Cryptography.SHA256.Create()) {
                    var pathHash=sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(String.Join("\n",selected.ToArray())));
                    if(Convert.ToBase64String(pathHash)!=Environment.GetEnvironmentVariable("MT_APPROVED"))
                        throw new IOException("Selection changed");
                }
            }
            if(mode=="review") {
                if(eligible>100000) throw new IOException("Preview limit");
                foreach(string key in selected) Console.WriteLine("path|"+key);
            }
            if(mode=="release") {
                foreach(var process in System.Diagnostics.Process.GetProcesses()) {
                    using(process) if(System.Text.RegularExpressions.Regex.IsMatch(process.ProcessName,Environment.GetEnvironmentVariable("MT_BUSY")))
                        throw new IOException("Application running");
                }
                foreach(string key in files) if(hashes.ContainsKey(key))
                    CopyOrCompare(source,target,key,false,true,hashes[key]);
            }
            Console.WriteLine("verified|"+checksum+"|"+eligible+"|"+reclaim);
        });
    }
}
