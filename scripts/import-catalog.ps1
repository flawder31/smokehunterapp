$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$library = Join-Path $root 'photo-library/photos-combined'
$images = Join-Path $root 'public/catalog'
New-Item -ItemType Directory -Force $images | Out-Null
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

public static class CatalogPhoto
{
    public static void Prepare(string source, string destination)
    {
        using (var original = Image.FromFile(source))
        {
            double scale = Math.Min(1, 420.0 / Math.Max(original.Width, original.Height));
            int width = Math.Max(1, (int)Math.Round(original.Width * scale));
            int height = Math.Max(1, (int)Math.Round(original.Height * scale));
            using (var image = new Bitmap(width, height, PixelFormat.Format32bppArgb))
            {
                using (var graphics = Graphics.FromImage(image))
                {
                    graphics.CompositingMode = CompositingMode.SourceCopy;
                    graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    graphics.DrawImage(original, 0, 0, width, height);
                }

                int[] queue = new int[width * height];
                bool[] seen = new bool[queue.Length];
                int head = 0, tail = 0;
                for (int x = 0; x < width; x++)
                {
                    Visit(image, queue, seen, ref tail, x, 0);
                    Visit(image, queue, seen, ref tail, x, height - 1);
                }
                for (int y = 0; y < height; y++)
                {
                    Visit(image, queue, seen, ref tail, 0, y);
                    Visit(image, queue, seen, ref tail, width - 1, y);
                }
                while (head < tail)
                {
                    int point = queue[head++];
                    int x = point % width, y = point / width;
                    image.SetPixel(x, y, Color.Transparent);
                    Visit(image, queue, seen, ref tail, x - 1, y);
                    Visit(image, queue, seen, ref tail, x + 1, y);
                    Visit(image, queue, seen, ref tail, x, y - 1);
                    Visit(image, queue, seen, ref tail, x, y + 1);
                }

                int left = width, top = height, right = -1, bottom = -1;
                for (int y = 0; y < height; y++)
                for (int x = 0; x < width; x++)
                {
                    if (image.GetPixel(x, y).A < 8) continue;
                    left = Math.Min(left, x);
                    right = Math.Max(right, x);
                    top = Math.Min(top, y);
                    bottom = Math.Max(bottom, y);
                }
                if (right < left) throw new InvalidOperationException("Empty product image");
                using (var trimmed = image.Clone(
                    Rectangle.FromLTRB(left, top, right + 1, bottom + 1), PixelFormat.Format32bppArgb))
                    trimmed.Save(destination, ImageFormat.Png);
            }
        }
    }

    private static void Visit(Bitmap image, int[] queue, bool[] seen, ref int tail, int x, int y)
    {
        if (x < 0 || y < 0 || x >= image.Width || y >= image.Height) return;
        int point = y * image.Width + x;
        if (seen[point]) return;
        seen[point] = true;
        Color color = image.GetPixel(x, y);
        int min = Math.Min(color.R, Math.Min(color.G, color.B));
        int max = Math.Max(color.R, Math.Max(color.G, color.B));
        if (color.A < 8 || (min >= 231 && max - min <= 15))
            queue[tail++] = point;
    }
}
"@

$photos = @{}
$entries = Import-Csv (Join-Path $library 'files.csv') -Delimiter ';' |
    Group-Object original | ForEach-Object {
        $row = $_.Group | Sort-Object @{ Expression = { $_.status -ne 'ok' } } | Select-Object -First 1
        $brand = $row.brand.Replace('_', ' ')
        $model = $row.model.Replace('_', ' ')
        $stem = [IO.Path]::GetFileNameWithoutExtension($row.original)
        $prefix = (($brand + ' ' + $model) -split '[^\p{L}\p{N}]+' | ForEach-Object {
            [regex]::Escape($_)
        }) -join '[\W_]*'
        if ($stem -match "^$prefix[\W_]*(.*)$") { $stem = $Matches[1] }
        elseif ($row.model -eq 'Click_Cart') { $stem = $stem -replace '^HQD_Click_', '' }
        $variant = (($stem -creplace '([a-z])([A-Z])', '$1 $2') -replace '_+', ' ').Trim()
        $name = "$brand $model"
        if ($variant) { $name += " — $variant" }
        $photo = $null
        if ($row.status -eq 'ok') {
            if (!$photos.ContainsKey($row.sha256)) {
                $filename = $row.sha256.Substring(0, 20) + '.png'
                try {
                    [CatalogPhoto]::Prepare((Join-Path $library $row.file), (Join-Path $images $filename))
                    $photos[$row.sha256] = $filename
                } catch {
                    Write-Warning "Could not prepare $($row.file): $_"
                    $photos[$row.sha256] = $null
                }
            }
            $photo = $photos[$row.sha256]
        }
        [ordered]@{
            id = 'library:' + $row.original
            name = $name
            brand = $brand
            category = if ($row.model -match '^X_Link_|^Click_Cart$') { 'cartridges' } else { 'vapes' }
            image = $photo
            keywords = $variant
        }
    }
$json = ConvertTo-Json -InputObject @($entries) -Depth 3
[IO.File]::WriteAllText((Join-Path $root 'src/catalog-library.json'), $json + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
Write-Output ("{0} catalog entries, {1} entries with photos" -f @($entries).Count, @($entries | Where-Object image).Count)
