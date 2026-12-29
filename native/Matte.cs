// Small CPU bridge for the pinned U²-NetP model. RGB and masks stay in a task-owned folder.
using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Runtime.CompilerServices;
using Windows.AI.MachineLearning;

internal static class Matte {
    const int Side = 320;
    const int Count = Side * Side;

    private static float[] Prepare(string input) {
        if (new FileInfo(input).Length != Count * 3) throw new InvalidDataException("输入尺寸不正确");
        var rgb = File.ReadAllBytes(input);
        var plane = new float[Count * 3];
        float maximum = Math.Max(1, (int)rgb.Max());
        float[] mean = { .485f, .456f, .406f };
        float[] std = { .229f, .224f, .225f };
        for (int c = 0; c < 3; c++)
            for (int i = 0; i < Count; i++)
                plane[c * Count + i] = (rgb[i * 3 + c] / maximum - mean[c]) / std[c];
        return plane;
    }

    // Keep WinRT type loading inside the exception boundary on older Windows releases.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static float[] Predict(string path, float[] pixels) {
        using (var model = LearningModel.LoadFromFilePath(path))
        using (var session = new LearningModelSession(model, new LearningModelDevice(LearningModelDeviceKind.Cpu)))
        using (var input = TensorFloat.CreateFromArray(new long[] {1, 3, Side, Side}, pixels)) {
            var binding = new LearningModelBinding(session);
            binding.Bind(model.InputFeatures.First().Name, input);
            var result = session.Evaluate(binding, "subject");
            using (var mask = (TensorFloat)result.Outputs[model.OutputFeatures.First().Name])
                return mask.GetAsVectorView().ToArray();
        }
    }

    private static byte[] Normalize(float[] pixels) {
        if (pixels.Length != Count) throw new InvalidDataException("模型输出尺寸异常");
        float min = pixels.Min(), max = pixels.Max();
        if (!(max - min > 0.000001f) || max < 0.01f) throw new InvalidDataException("未找到明显主体，请换用主体更清晰的图片");
        var mask = new byte[Count];
        for (int i = 0; i < Count; i++)
            mask[i] = (byte)Math.Round(255.0 * (pixels[i] - min) / (max - min));
        return mask;
    }

    [MTAThread]
    public static int Main(string[] args) {
        try {
            if (args.Length != 3) return 2;
            var pixels = Prepare(args[1]);
            var bytes = Normalize(Predict(Path.GetFullPath(args[0]), pixels));
            using (var output = new FileStream(args[2], FileMode.CreateNew, FileAccess.Write, FileShare.None))
                output.Write(bytes, 0, bytes.Length);
            return 0;
        } catch (Exception error) {
            Console.OutputEncoding = new UTF8Encoding(false);
            Console.Error.WriteLine(error is InvalidDataException ? error.Message :
                "无法在当前系统运行 Windows ML。请更新至 Windows 11，也可使用纯色背景移除。(" + error.HResult.ToString("X8") + ")");
            return 1;
        }
    }
}
