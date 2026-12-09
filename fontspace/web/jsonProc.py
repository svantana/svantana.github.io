import json

blacklist = ['Poppins', 'Bitter', 'Titillium Web']

with open('google_fonts_pop.json', 'r') as myfile:
    jsonString=myfile.read()

jsonLengths = [len(jsonString)]
J = json.loads(jsonString)
F = J['items']
outDict = {}
maxCount = 40
for i in range(0,maxCount):
    if F[i]['family'] not in blacklist:
        outDict[F[i]['family']] = F[i]['files']
    
#sortedNames=sorted(outDict.keys(), key=lambda x:x.lower())
#outDictSorted = {}
#for name in sortedNames:
#    outDictSorted[name] = outDict[name]
    
jsonStringOut = json.dumps(outDict)
jsonLengths.append(len(jsonStringOut))
#jsonStringOut = jsonStringOut.replace('"', "'");
jsonStringOut = jsonStringOut.replace('http://fonts.gstatic.com/s/', '');
jsonLengths.append(len(jsonStringOut))
print jsonLengths
#print "var fontJson = '" + jsonStringOut + "'"

with open("fontList.js", "w") as text_file:
    text_file.write("var fontJson = '" + jsonStringOut + "'")

if 0: # download all fonts
    import urllib
    fontNames = outDict.keys();
    for fontName in fontNames:
        fileDict = outDict[fontName]
        fileKeys = fileDict.keys()
        for key in fileKeys:
            url = fileDict[key];
            dst = "/Users/svante/data/fonts/" + fontName + "_" + key + ".ttf"
            print dst + " from " + url
            urllib.urlretrieve (url, dst)  
    