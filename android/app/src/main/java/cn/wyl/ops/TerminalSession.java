package cn.wyl.ops;

import java.io.IOException;
import java.util.function.BiConsumer;

interface TerminalSession extends AutoCloseable {
    void start(int cols, int rows, BiConsumer<String, String> event) throws Exception;
    void write(String data) throws IOException;
    void resize(int cols, int rows) throws IOException;
    void stop();
    @Override void close();
}
